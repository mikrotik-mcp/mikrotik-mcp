use socks5_access::{audit::Audit, control::SessionControl, gate::Gate, usage::Accounting};
use std::{
    fs::{self, OpenOptions},
    io,
    net::TcpListener,
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};

static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn stop(_: libc::c_int) {
    STOP.store(true, Ordering::Relaxed);
}
fn check(ret: libc::c_int) -> io::Result<()> {
    if ret < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn handoff(path: &Path, directory: bool) -> io::Result<()> {
    let fd = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let meta = fd.metadata()?;
    if !(directory && meta.is_dir() || !directory && meta.is_file() && meta.nlink() == 1) {
        return Err(io::Error::other("unexpected accounting mount entry"));
    }
    unsafe {
        check(libc::fchown(fd.as_raw_fd(), 65534, 65534))?;
        check(libc::fchmod(
            fd.as_raw_fd(),
            if directory { 0o700 } else { 0o600 },
        ))
    }
}

fn drop_privileges(usage: Option<&Path>) -> io::Result<()> {
    if unsafe { libc::geteuid() } != 0 {
        return Ok(());
    }
    if let Some(dir) = usage {
        handoff(dir, true)?;
        for name in ["usage-v1.json", "sessions-v1.json", ".sessions-v1.journal"] {
            match handoff(&dir.join(name), false) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                other => other?,
            }
        }
    }
    unsafe {
        check(libc::setgroups(0, std::ptr::null()))?;
        check(libc::setgid(65534))?;
        check(libc::setuid(65534))
    }
}
fn main() -> io::Result<()> {
    let dir = Path::new("/run/socks-usage");
    let mounted = fs::read_to_string("/proc/self/mountinfo")?
        .lines()
        .any(|l| l.split_ascii_whitespace().nth(4) == dir.to_str());
    drop_privileges(mounted.then_some(dir))?;
    let mut control = mounted.then(|| SessionControl::new(dir)).transpose()?;
    let usage = mounted.then(|| Accounting::open(dir)).transpose()?;
    let audit = control
        .as_ref()
        .map(|c| Audit::open(dir, c.generation().to_owned()))
        .transpose()?;
    let gate = Arc::new(Gate::new(
        "/run/socks-access".into(),
        std::net::SocketAddrV4::new(std::net::Ipv4Addr::LOCALHOST, 1081),
        usage,
        audit,
    ));
    let listener = TcpListener::bind(("127.0.0.1", 1082))?;
    listener.set_nonblocking(true)?;
    unsafe {
        for sig in [libc::SIGINT, libc::SIGTERM] {
            if libc::signal(sig, stop as *const () as libc::sighandler_t) == libc::SIG_ERR {
                return Err(io::Error::last_os_error());
            }
        }
    }
    let slots = Arc::new(AtomicUsize::new(0));
    let mut next_policy = Instant::now();
    let mut next_flush = Instant::now() + Duration::from_secs(5);
    while !STOP.load(Ordering::Relaxed) {
        let now = Instant::now();
        if now >= next_policy {
            gate.recheck();
            if let Some(c) = &mut control {
                if let Err(e) = c.poll(SystemTime::now(), |key| gate.disconnect(key)) {
                    eprintln!("process disconnect requests: {e}");
                }
            }
            next_policy = now + Duration::from_secs(1);
        }
        if now >= next_flush {
            if let Err(e) = gate.flush() {
                eprintln!("persist counters: {e}");
            }
            next_flush = now + Duration::from_secs(5);
        }
        // Poll readiness without introducing an artificial handshake delay.
        let mut pollfd = libc::pollfd {
            fd: listener.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        let ready = unsafe { libc::poll(&mut pollfd, 1, 100) };
        if ready == 0 {
            continue;
        }
        if ready < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return Err(err);
        }
        let client = match listener.accept() {
            Ok((c, _)) => c,
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                continue
            }
            Err(e) => return Err(e),
        };
        if slots.load(Ordering::Relaxed) >= 512 {
            continue;
        }
        slots.fetch_add(1, Ordering::Relaxed);
        let gate = gate.clone();
        let active = slots.clone();
        if let Err(e) = thread::Builder::new().spawn(move || {
            let _ = gate.handle(client);
            active.fetch_sub(1, Ordering::Relaxed);
        }) {
            slots.fetch_sub(1, Ordering::Relaxed);
            eprintln!("start session: {e}");
        }
    }
    gate.flush()
}
