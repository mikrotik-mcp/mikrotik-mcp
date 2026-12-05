use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

fn nonce() -> io::Result<String> {
    let mut bytes = [0; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub struct SessionControl {
    directory: PathBuf,
    boot: String,
    published: Option<SystemTime>,
    completed: HashMap<String, SystemTime>,
}

impl SessionControl {
    pub fn generation(&self) -> &str {
        &self.boot
    }
    pub fn new(directory: &Path) -> io::Result<Self> {
        Ok(Self {
            directory: directory.into(),
            boot: nonce()?,
            published: None,
            completed: HashMap::new(),
        })
    }

    pub fn poll(
        &mut self,
        now: SystemTime,
        mut disconnect: impl FnMut(&str) -> io::Result<()>,
    ) -> io::Result<()> {
        if self.published.is_none_or(|t| {
            now.duration_since(t)
                .map_or(true, |d| d >= Duration::from_secs(20))
        }) {
            let tmp = self.directory.join(format!(".publish-{}", nonce()?));
            let mut file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&tmp)?;
            let result = file
                .write_all(self.boot.as_bytes())
                .and_then(|_| fs::rename(&tmp, self.directory.join("disconnect-v1")));
            if result.is_err() {
                let _ = fs::remove_file(tmp);
            }
            result?;
            self.published = Some(now);
        }
        self.completed.retain(|_, until| *until >= now);
        let millis = now
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i128;
        for entry in fs::read_dir(&self.directory)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            let mut fields = name.split('-');
            let (Some("disconnect"), Some(timestamp), Some(id), Some(user), None) = (
                fields.next(),
                fields.next(),
                fields.next(),
                fields.next(),
                fields.next(),
            ) else {
                continue;
            };
            if timestamp.len() != 13
                || !timestamp.bytes().all(|b| b.is_ascii_digit())
                || !hex(id, 32)
                || !hex(user, 64)
                || !entry.file_type()?.is_file()
            {
                continue;
            }
            let age = millis - timestamp.parse::<i128>().unwrap();
            let path = entry.path();
            if age > 300_000 {
                let _ = fs::remove_file(path);
                continue;
            }
            if !(-30_000..=60_000).contains(&age) {
                continue;
            }
            if !self.completed.contains_key(name) {
                let Ok(file) = OpenOptions::new()
                    .read(true)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                    .open(&path)
                else {
                    continue;
                };
                if !file.metadata()?.is_file() {
                    continue;
                }
                let mut data = Vec::new();
                file.take(33).read_to_end(&mut data)?;
                if data != self.boot.as_bytes() {
                    continue;
                }
                disconnect(user)?;
                self.completed
                    .insert(name.to_owned(), now + Duration::from_secs(120));
            }
            if fs::remove_file(path).is_ok() {
                self.completed.remove(name);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_current_boot_can_disconnect() {
        let dir = std::env::temp_dir().join(nonce().unwrap());
        fs::create_dir(&dir).unwrap();
        let now = SystemTime::now();
        let mut control = SessionControl::new(&dir).unwrap();
        control.poll(now, |_| panic!()).unwrap();
        let user = "a".repeat(64);
        let path = dir.join(format!(
            "disconnect-{}-{}-{user}",
            now.duration_since(UNIX_EPOCH).unwrap().as_millis(),
            nonce().unwrap()
        ));
        fs::write(&path, "previous boot").unwrap();
        control.poll(now, |_| panic!()).unwrap();
        fs::copy(dir.join("disconnect-v1"), &path).unwrap();
        let mut calls = Vec::new();
        control
            .poll(now, |id| {
                calls.push(id.to_owned());
                Ok(())
            })
            .unwrap();
        assert_eq!(calls, [user]);
        assert!(!path.exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
