//! Commit browser replacements before making their new IP grants visible to relay threads.
use crate::{
    devices::{browser_label, DeviceScope, Devices, TemporaryDevice},
    form::DeviceRow,
    leases::Leases,
    network::{BrowserNetworks, Proof, RenewalError, Status},
    sessions::*,
};
use chrono::{DateTime, Utc};
use std::{
    io,
    net::IpAddr,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
pub struct Identity {
    store: BrowserStore,
    networks: BrowserNetworks,
    devices: Devices,
    policy: PathBuf,
}
pub struct Login<'a> {
    pub user: &'a str,
    pub stamp: &'a str,
    pub previous: &'a str,
    pub form: &'a str,
    pub agent: &'a str,
    pub remember: bool,
    pub peer: IpAddr,
    pub authorized: Duration,
    pub ttl: Duration,
}
pub struct SessionView {
    pub user: String,
    pub token: Option<String>,
    pub browser_end: Option<SystemTime>,
    pub grant_end: Option<SystemTime>,
    pub devices: Vec<DeviceRow>,
    pub capacity: bool,
}
fn format_time(t: DateTime<Utc>) -> String {
    t.format("%H:%M UTC, %-d %b %Y").to_string()
}
impl Identity {
    pub fn open(dir: &Path, policy: &Path) -> io::Result<Self> {
        Ok(Self {
            store: BrowserStore::open(dir)?,
            networks: Default::default(),
            devices: Default::default(),
            policy: policy.into(),
        })
    }
    pub fn network(
        &mut self,
        leases: &mut Leases,
        id: &str,
        peer: IpAddr,
        ttl: Duration,
        proof: Option<&Proof>,
    ) -> Result<Status, RenewalError> {
        self.networks.check(
            &mut self.store,
            leases,
            &self.policy,
            id,
            peer,
            SystemTime::now(),
            ttl,
            proof,
        )
    }
    fn rows(
        &mut self,
        leases: &Leases,
        scope: &DeviceScope,
        now: SystemTime,
    ) -> io::Result<Vec<DeviceRow>> {
        Ok(self
            .devices
            .list(
                &mut self.store,
                leases,
                scope,
                |id| self.networks.peer(id),
                now,
            )?
            .into_iter()
            .map(|d| DeviceRow {
                label: d.label,
                current: d.current,
                active: d.active,
                remembered: d.remembered,
                signedinat: d.since.map(format_time).unwrap_or_default(),
                expiresat: format_time(d.end),
            })
            .collect())
    }
    pub fn logout(&mut self, leases: &mut Leases, id: &str) -> io::Result<()> {
        if id.is_empty() {
            return Ok(());
        }
        if let Some(b) = self.store.records()?.get(id) {
            if let Some(ip) = self.networks.peer(id) {
                leases.release(ip, &b.username, id);
            }
            self.networks.forget(id);
            self.store.revoke(|k, _| k == id)?;
        }
        Ok(())
    }
    pub fn revoke(&mut self, leases: &mut Leases, key: &str) -> io::Result<()> {
        leases.revoke(key);
        self.store.revoke(|_, b| digest(&b.username) == key)?;
        self.networks.prune(&mut self.store, SystemTime::now())
    }
    pub fn saved(
        &mut self,
        leases: &mut Leases,
        id: &str,
        ip: IpAddr,
        agent: &str,
        renew: bool,
        ttl: Duration,
    ) -> io::Result<Option<SessionView>> {
        let now = SystemTime::now();
        let Some(b) = self.store.records()?.get(id).cloned() else {
            return Ok(None);
        };
        let end = SystemTime::from(b.expires);
        if end <= now
            || policy_stamp(&self.policy, &digest(&b.username)).as_ref() != Some(&b.policy)
        {
            return Ok(None);
        }
        if renew {
            let previous = self.networks.peer(id).map(|p| (p, b.username.as_str(), id));
            if !leases.transfer(ip, &b.username, id, &b.policy, end.min(now + ttl), previous) {
                return Err(io::Error::other("network capacity reached"));
            }
            self.networks.signed_in(id.into(), ip);
        }
        let grant_end = leases.expires(ip, &b.username, id).filter(|e| *e > now);
        let devices = self.rows(
            leases,
            &DeviceScope {
                user: &b.username,
                policy: &b.policy,
                session: id,
                form: "",
                user_agent: agent,
            },
            now,
        )?;
        Ok(Some(SessionView {
            user: b.username,
            token: None,
            browser_end: Some(end),
            grant_end,
            devices,
            capacity: false,
        }))
    }
    pub fn login(&mut self, leases: &mut Leases, req: Login) -> io::Result<SessionView> {
        let now = SystemTime::now();
        let expires = now + req.authorized.min(Duration::from_secs(7 * 86400));
        let grant_end = expires.min(now + req.ttl);
        let mut records = self.store.records()?.clone();
        let previous = records.get(req.previous).cloned();
        records.retain(|id, b| {
            SystemTime::from(b.expires) > now
                && id != req.previous
                && (b.username != req.user || b.policy == req.stamp)
        });
        let full = records.len() >= 1024
            || records.values().filter(|b| b.username == req.user).count() >= 16;
        let token = (req.remember && !full)
            .then(random_token::<32>)
            .transpose()?;
        let id = token.as_deref().map(digest).unwrap_or_default();
        let old = self
            .networks
            .peer(req.previous)
            .zip(previous.as_ref())
            .map(|(ip, b)| (ip, b.username.as_str(), req.previous));
        let mut next = leases.clone();
        if req.authorized.is_zero()
            || !next.transfer(req.peer, req.user, &id, req.stamp, grant_end, old)
        {
            return Err(io::Error::other("network grant unavailable"));
        }
        let label = browser_label(req.agent);
        if token.is_some() {
            records.insert(
                id.clone(),
                Browser {
                    portal_subject: None,
                    resource_id: None,
                    username: req.user.into(),
                    expires: expires.into(),
                    policy: req.stamp.into(),
                    device: label.clone(),
                    signed_in_at: Some(now.into()),
                },
            );
            self.store.save(records)?;
        } else {
            self.logout(leases, req.previous)?;
        }
        *leases = next;
        self.networks.forget(req.previous);
        self.networks.prune(&mut self.store, now)?;
        self.devices.prune(leases, now);
        if token.is_some() {
            self.networks.signed_in(id.clone(), req.peer);
            self.devices.replace(req.user, req.form);
        } else {
            self.devices.observe(TemporaryDevice {
                user: req.user.into(),
                policy: req.stamp.into(),
                form_id: req.form.into(),
                peer: req.peer,
                expires: grant_end,
                since: now,
                label,
            });
        }
        let devices = self.rows(
            leases,
            &DeviceScope {
                user: req.user,
                policy: req.stamp,
                session: &id,
                form: req.form,
                user_agent: req.agent,
            },
            now,
        )?;
        Ok(SessionView {
            user: req.user.into(),
            browser_end: token.as_ref().map(|_| expires),
            token,
            grant_end: Some(grant_end),
            devices,
            capacity: req.remember && full,
        })
    }
}
