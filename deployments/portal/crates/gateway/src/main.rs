use anyhow::{anyhow, ensure, Result};
use std::{
    env, fs,
    net::{Ipv4Addr, SocketAddrV4},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};
use tokio::{net::TcpListener, sync::Semaphore, task::JoinSet};
use whatsapp_portal::{
    audit::Audit,
    control::SessionControl,
    form::Endpoint,
    identity::Identity,
    leases::Leases,
    listener::Web,
    portal::Portal,
    redirect::PortalRedirect,
    relay::Relay,
    tls::{Certificates, Manager},
};
use zeroize::Zeroizing;
fn env_or(key: &str, default: &str) -> String {
    env::var(key)
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.into())
}
async fn relay_loop(
    relay: Arc<Relay>,
    listener: TcpListener,
    port: u16,
    slots: Arc<Semaphore>,
) -> Result<()> {
    loop {
        let (client, _) = listener.accept().await?;
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let relay = relay.clone();
        let client = client.into_std()?;
        client.set_nonblocking(false)?;
        tokio::task::spawn_blocking(move || {
            let _slot = slot;
            let _ = relay.serve_client(client, SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
        });
    }
}
#[tokio::main]
async fn main() -> Result<()> {
    let bridge = env::var("PROXY_PORTAL_BRIDGE_URL").ok();
    let grants_marker = Path::new("/run/portal-resource-grants-v1");
    if grants_marker.try_exists()? {
        fs::remove_file(grants_marker)?;
    }
    let managed_grants = bridge.is_some();
    let host = if bridge.is_some() {
        env_or("PROXY_PORTAL_HOST", "portal.alitorki.ir")
    } else {
        env::var("WA_PORTAL_HOST")?
    };
    let redirect = PortalRedirect::new(
        &host,
        &env_or(
            "WA_PORTAL_PORT",
            if bridge.is_some() { "443" } else { "8443" },
        ),
    )
    .map_err(|e| anyhow!(e))?;
    let endpoint = Endpoint::new(
        &env_or("WA_PROXY_HOST", &host),
        env_or(
            "WA_CHAT_PORT",
            if bridge.is_some() { "5222" } else { "443" },
        )
        .parse()?,
        env_or("WA_MEDIA_PORT", "587").parse()?,
    )
    .map_err(|e| anyhow!(e))?;
    let server: SocketAddrV4 = env::var("RADIUS_SERVER")?.parse()?;
    ensure!(server.port() != 0, "invalid RADIUS port");
    let private = Path::new("/run/whatsapp-private");
    let secret = Zeroizing::new(fs::read(private.join("radius.secret"))?);
    let bytes = secret.strip_suffix(b"\n").unwrap_or(&secret);
    let bytes = bytes.strip_suffix(b"\r").unwrap_or(bytes);
    ensure!(
        (16..=253).contains(&bytes.len()) && !bytes.iter().any(|b| matches!(b, 0 | 10 | 13)),
        "invalid shared secret"
    );
    let ttl: u64 = env_or("WA_LEASE_SECONDS", "3600").parse()?;
    ensure!((1..=86400).contains(&ttl), "invalid lease duration");
    let http = TcpListener::bind("0.0.0.0:80").await?;
    let https = TcpListener::bind("0.0.0.0:8443").await?;
    let mut listeners = vec![];
    for (external, internal) in [(443, 10443), (5222, 15222), (587, 10587)] {
        listeners.push((
            TcpListener::bind((Ipv4Addr::UNSPECIFIED, external)).await?,
            internal,
        ));
    }
    let mut jobs = JoinSet::<Result<()>>::new();
    let cert = match env_or("WA_ACME", "false").as_str() {
        "false" => Certificates::fixed(&host, private)?,
        "true" => {
            let manager = Manager::open(
                &host,
                Path::new("/run/whatsapp-acme"),
                env::var("WA_ACME_EMAIL").ok(),
            )?;
            let cert = manager.certificates.clone();
            jobs.spawn(async move {
                manager.run().await;
                Ok(())
            });
            cert
        }
        _ => return Err(anyhow!("invalid WA_ACME")),
    };
    let dir = Path::new("/run/whatsapp-usage");
    let policy = PathBuf::from("/run/whatsapp-access");
    let mut control = SessionControl::new(dir)?;
    let epoch = control.generation().to_owned();
    let public_relay = match env_or("WA_PUBLIC_RELAY", "false").as_str() {
        "false" => false,
        "true" if bridge.is_some() => true,
        _ => anyhow::bail!("WA_PUBLIC_RELAY must be false or true with a central portal"),
    };
    let leases = Arc::new(Mutex::new(
        Leases::new(&policy).with_public_relay(public_relay),
    ));
    let relay = Arc::new(Relay::new(
        leases.clone(),
        Some(Audit::open(dir, epoch.clone())?),
    ));
    let portal = Arc::new(Portal {
        identity: Mutex::new(Identity::open(dir, &policy)?),
        leases,
        policy,
        endpoint,
        server,
        secret: Zeroizing::new(bytes.into()),
        ttl: Duration::from_secs(ttl),
        locations: Default::default(),
        attempts: Default::default(),
        slots: Semaphore::new(8),
    });
    let callback: whatsapp_portal::listener::Handler = if let Some(url) = bridge {
        let central = Arc::new(whatsapp_portal::central::Central::open(
            portal.clone(),
            &url,
            dir,
            private,
            redirect.target(),
        )?);
        if let Ok(bind) = env::var("PROXY_PORTAL_OVPN_RADIUS_BIND") {
            let nas = env::var("PROXY_PORTAL_OVPN_NAS_IP")?.parse()?;
            jobs.spawn(whatsapp_portal::vpn_radius::listen(
                bind.parse()?,
                nas,
                central.clone(),
            ));
        }
        Arc::new(move |r, ip| central.handle(r, ip))
    } else {
        let handler = portal.clone();
        Arc::new(move |r, ip| handler.handle(r, ip))
    };
    let web = Arc::new(Web {
        host,
        redirect,
        certificates: cert.clone(),
        portal: callback,
    });
    jobs.spawn(web.clone().listen(http, false));
    jobs.spawn(web.listen(https, true));
    let slots = Arc::new(Semaphore::new(512));
    for (listener, port) in listeners {
        jobs.spawn(relay_loop(relay.clone(), listener, port, slots.clone()));
    }
    let ready = Path::new("/run/whatsapp-portal.ready");
    if managed_grants {
        fs::write(grants_marker, b"1\n")?;
    }
    let mut signal = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    let mut ticks = tokio::time::interval(Duration::from_secs(1));
    let mut sampled = None::<Instant>;
    let result = loop {
        tokio::select! {
            _=signal.recv()=>break Ok(()),
            _=tokio::signal::ctrl_c()=>break Ok(()),
            job=jobs.join_next()=>break job.unwrap()?,
            _=ticks.tick()=>{
                let now=SystemTime::now();
                let res=control.poll(now,|key|{
                    portal.identity.lock().unwrap().revoke(&mut portal.leases.lock().unwrap(),key)?;
                    relay.sweep(now);
                    Ok(())
                });
                if let Err(e)=res{eprintln!("control update: {e}");}
                relay.sweep(now);
                if sampled.is_none_or(|t|t.elapsed()>=Duration::from_secs(5)){
                    if let Err(e)=relay.flush(dir,&epoch){eprintln!("persist usage: {e}");}else{sampled=Some(Instant::now());}
                }
                if cert.ready(){if !ready.exists(){fs::write(ready,b"ready\n")?;}}else if ready.exists(){fs::remove_file(ready)?;}
            }
        }
    };
    let _ = fs::remove_file(ready);
    if managed_grants {
        let _ = fs::remove_file(grants_marker);
    }
    jobs.abort_all();
    relay.shutdown();
    let deadline = Instant::now() + Duration::from_secs(5);
    while relay.active_count() > 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    relay.flush(dir, &epoch)?;
    result
}
