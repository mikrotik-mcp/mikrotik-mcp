//! Each browser owns a separate grant. An IP may have multiple authorized accounts.
use crate::sessions::{digest, policy_stamp};
use std::{
    collections::HashMap,
    net::IpAddr,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Clone)]
struct Grant {
    user: String,
    generation: String,
    owners: HashMap<String, SystemTime>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Attribution {
    Shared,
    Account(String),
}

#[derive(Clone)]
pub struct Leases {
    dir: PathBuf,
    peers: HashMap<IpAddr, HashMap<String, Grant>>,
}
impl Leases {
    pub fn new(policy: &Path) -> Self {
        Self {
            dir: policy.into(),
            peers: HashMap::new(),
        }
    }
    fn remove_owner(&mut self, ip: IpAddr, key: &str, owner: &str) {
        if let Some(users) = self.peers.get_mut(&ip) {
            if let Some(grant) = users.get_mut(key) {
                grant.owners.remove(owner);
                if grant.owners.is_empty() {
                    users.remove(key);
                }
            }
            if users.is_empty() {
                self.peers.remove(&ip);
            }
        }
    }
    pub fn release(&mut self, ip: IpAddr, user: &str, owner: &str) {
        self.remove_owner(ip.to_canonical(), &digest(user), owner);
    }
    pub fn revoke(&mut self, key: &str) {
        self.peers.retain(|_, users| {
            users.remove(key);
            !users.is_empty()
        });
    }
    pub fn sweep(&mut self, now: SystemTime) {
        self.peers.retain(|_, users| {
            users.retain(|key, g| {
                g.owners.retain(|_, end| *end > now);
                !g.owners.is_empty() && policy_stamp(&self.dir, key).as_ref() == Some(&g.generation)
            });
            !users.is_empty()
        });
    }
    pub fn retains(&self, ip: IpAddr, attribution: &Attribution) -> bool {
        self.peers
            .get(&ip.to_canonical())
            .is_some_and(|users| match attribution {
                Attribution::Shared => !users.is_empty(),
                Attribution::Account(user) => users.contains_key(&digest(user)),
            })
    }
    pub fn expires(&self, ip: IpAddr, user: &str, owner: &str) -> Option<SystemTime> {
        self.peers
            .get(&ip.to_canonical())?
            .get(&digest(user))?
            .owners
            .get(owner)
            .copied()
    }
    pub fn attribution(&mut self, ip: IpAddr, now: SystemTime) -> Option<Attribution> {
        let users = self.peers.get_mut(&ip.to_canonical())?;
        users.retain(|key, g| {
            g.owners.retain(|_, until| *until > now);
            !g.owners.is_empty() && policy_stamp(&self.dir, key).as_ref() == Some(&g.generation)
        });
        match users.len() {
            0 => {
                self.peers.remove(&ip.to_canonical());
                None
            }
            1 => Some(Attribution::Account(users.values().next()?.user.clone())),
            _ => Some(Attribution::Shared),
        }
    }
    /// Validate the destination before releasing the browser's previous grant.
    pub fn transfer(
        &mut self,
        ip: IpAddr,
        user: &str,
        owner: &str,
        generation: &str,
        end: SystemTime,
        previous: Option<(IpAddr, &str, &str)>,
    ) -> bool {
        let ip = ip.to_canonical();
        let key = digest(user);
        if policy_stamp(&self.dir, &key).as_deref() != Some(generation) {
            return false;
        }
        let fits = match self.peers.get(&ip) {
            None => self.peers.len() < 1024,
            Some(users) => users.contains_key(&key) || users.len() < 64,
        };
        if !fits {
            let Some((old_ip, old_user, old_owner)) = previous else {
                return false;
            };
            let old_ip = old_ip.to_canonical();
            let Some(users) = self.peers.get(&old_ip) else {
                return false;
            };
            let Some(old) = users.get(&digest(old_user)) else {
                return false;
            };
            if old.owners.len() != 1
                || !old.owners.contains_key(old_owner)
                || !(old_ip == ip && old_user != user
                    || !self.peers.contains_key(&ip) && users.len() == 1)
            {
                return false;
            }
        }
        if let Some((old_ip, old_user, old_owner)) = previous {
            self.release(old_ip, old_user, old_owner);
        }
        let users = self.peers.entry(ip).or_default();
        let grant = users.entry(key).or_insert_with(|| Grant {
            user: user.into(),
            generation: generation.into(),
            owners: HashMap::new(),
        });
        if grant.generation != generation {
            grant.owners.clear();
            grant.generation = generation.into();
        }
        grant.owners.insert(owner.into(), end);
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::Duration};
    #[test]
    fn shared_nat_remains_authorized_when_one_browser_moves() {
        let dir = std::env::temp_dir().join(crate::sessions::random_token::<16>().unwrap());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("policy-v1"), "").unwrap();
        let mut leases = Leases::new(&dir);
        let ip = "192.0.2.1".parse().unwrap();
        let new_ip = "192.0.2.2".parse().unwrap();
        let now = SystemTime::now();
        let end = now + Duration::from_secs(60);
        for user in ["alice", "ben"] {
            let key = digest(user);
            fs::write(dir.join(format!("allow-{key}")), "").unwrap();
            assert!(leases.transfer(
                ip,
                user,
                user,
                &policy_stamp(&dir, &key).unwrap(),
                end,
                None
            ));
        }
        assert_eq!(leases.attribution(ip, now), Some(Attribution::Shared));
        let stamp = policy_stamp(&dir, &digest("alice")).unwrap();
        assert!(leases.transfer(
            new_ip,
            "alice",
            "alice",
            &stamp,
            end,
            Some((ip, "alice", "alice"))
        ));
        assert_eq!(
            leases.attribution(ip, now),
            Some(Attribution::Account("ben".into()))
        );
        leases.revoke(&digest("alice"));
        assert_eq!(leases.attribution(new_ip, now), None);
        assert_eq!(leases.attribution(ip, end), None);
        fs::remove_dir_all(dir).unwrap();
    }
}
