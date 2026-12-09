//! Notification renewal requires the same browser, network and one-use CSRF proof.
use crate::{
    leases::Leases,
    sessions::{digest, owns_resource, policy_stamp, random_token, BrowserStore},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io,
    net::IpAddr,
    path::Path,
    time::{Duration, SystemTime},
};
use subtle::ConstantTimeEq;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    pub change_id: String,
    pub csrf: String,
}
struct Network {
    last: Option<IpAddr>,
    pending: Option<(IpAddr, Proof)>,
}
#[derive(Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum Status {
    SignedOut,
    Current,
    Changed {
        reason: &'static str,
        #[serde(flatten)]
        proof: Proof,
    },
}
#[derive(Debug)]
pub enum RenewalError {
    Storage(io::Error),
    Stale,
    InvalidCsrf,
    Capacity,
}
impl From<io::Error> for RenewalError {
    fn from(err: io::Error) -> Self {
        Self::Storage(err)
    }
}
#[derive(Default)]
pub struct BrowserNetworks {
    entries: HashMap<String, Network>,
}
impl BrowserNetworks {
    pub fn peer(&self, id: &str) -> Option<IpAddr> {
        self.entries.get(id)?.last
    }
    pub fn forget(&mut self, id: &str) {
        self.entries.remove(id);
    }
    pub fn prune(&mut self, store: &mut BrowserStore, now: SystemTime) -> io::Result<()> {
        let records = store.records()?;
        self.entries.retain(|id, _| {
            records
                .get(id)
                .is_some_and(|b| b.expires > DateTime::<Utc>::from(now))
        });
        Ok(())
    }
    pub fn signed_in(&mut self, id: String, peer: IpAddr) {
        self.entries.insert(
            id,
            Network {
                last: Some(peer.to_canonical()),
                pending: None,
            },
        );
    }
    #[allow(clippy::too_many_arguments)]
    pub fn check(
        &mut self,
        store: &mut BrowserStore,
        leases: &mut Leases,
        policy: &Path,
        id: &str,
        ip: IpAddr,
        now: SystemTime,
        ttl: Duration,
        proof: Option<&Proof>,
    ) -> Result<Status, RenewalError> {
        let ip = ip.to_canonical();
        let Some(user) = store.records()?.get(id) else {
            self.forget(id);
            return Ok(Status::SignedOut);
        };
        if DateTime::<Utc>::from(now) >= user.expires
            || policy_stamp(policy, &digest(&user.username)).as_ref() != Some(&user.policy)
            || user
                .resource_id
                .as_ref()
                .is_some_and(|resource| !owns_resource(policy, resource, &digest(&user.username)))
        {
            self.forget(id);
            return Ok(Status::SignedOut);
        }
        let network = self.entries.entry(id.to_owned()).or_insert(Network {
            last: None,
            pending: None,
        });
        if let Some(submitted) = proof {
            let Some((peer, saved)) = &network.pending else {
                return Err(RenewalError::Stale);
            };
            if *peer != ip
                || !bool::from(
                    saved
                        .change_id
                        .as_bytes()
                        .ct_eq(submitted.change_id.as_bytes()),
                )
            {
                return Err(RenewalError::Stale);
            }
            if !bool::from(saved.csrf.as_bytes().ct_eq(submitted.csrf.as_bytes())) {
                return Err(RenewalError::InvalidCsrf);
            }
            let end = (now + ttl).min(SystemTime::from(user.expires));
            if !leases.transfer_resource(
                ip,
                &user.username,
                id,
                &user.policy,
                end,
                network.last.map(|old| (old, user.username.as_str(), id)),
                user.resource_id.as_deref(),
            ) {
                return Err(RenewalError::Capacity);
            }
            network.last = Some(ip);
            network.pending = None;
            return Ok(Status::Current);
        }
        let reason = match network.last {
            None => "lease-missing",
            Some(last) if last != ip => "network-changed",
            Some(_)
                if leases
                    .expires(ip, &user.username, id)
                    .is_some_and(|end| end > now) =>
            {
                network.pending = None;
                return Ok(Status::Current);
            }
            Some(_) => "lease-expired",
        };
        if network.pending.as_ref().is_none_or(|(peer, _)| *peer != ip) {
            network.pending = Some((
                ip,
                Proof {
                    change_id: random_token::<16>()?,
                    csrf: random_token::<24>()?,
                },
            ));
        }
        Ok(Status::Changed {
            reason,
            proof: network.pending.as_ref().unwrap().1.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::{Browser, Records};
    use std::fs;

    #[test]
    fn renewal_is_bound_to_the_new_peer_and_consumed_once() {
        let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("policy-v1"), "").unwrap();
        let user = "alice";
        let key = digest(user);
        fs::write(dir.join(format!("allow-{key}")), "").unwrap();
        let generation = policy_stamp(&dir, &key).unwrap();
        let now = SystemTime::now();
        let ttl = Duration::from_secs(60);
        let id = digest("browser");
        let mut records = Records::new();
        records.insert(
            id.clone(),
            Browser {
                portal_subject: None,
                resource_id: None,
                username: user.into(),
                expires: (now + ttl).into(),
                policy: generation.clone(),
                device: "".into(),
                signed_in_at: None,
            },
        );
        let mut store = BrowserStore::open(&dir).unwrap();
        store.save(records).unwrap();
        let mut leases = Leases::new(&dir);
        let mut networks = BrowserNetworks::default();
        let a = "192.0.2.1".parse().unwrap();
        let b = "192.0.2.2".parse().unwrap();
        assert!(leases.transfer(a, user, &id, &generation, now + ttl, None));
        networks.signed_in(id.clone(), a);
        let Status::Changed { proof, .. } = networks
            .check(&mut store, &mut leases, &dir, &id, b, now, ttl, None)
            .unwrap()
        else {
            panic!("missing notification proof")
        };
        assert!(matches!(
            networks.check(
                &mut store,
                &mut leases,
                &dir,
                &id,
                a,
                now,
                ttl,
                Some(&proof)
            ),
            Err(RenewalError::Stale)
        ));
        let wrong = Proof {
            csrf: String::new(),
            ..proof.clone()
        };
        assert!(matches!(
            networks.check(
                &mut store,
                &mut leases,
                &dir,
                &id,
                b,
                now,
                ttl,
                Some(&wrong)
            ),
            Err(RenewalError::InvalidCsrf)
        ));
        assert!(leases.expires(a, user, &id).is_some());
        assert!(matches!(
            networks
                .check(
                    &mut store,
                    &mut leases,
                    &dir,
                    &id,
                    b,
                    now,
                    ttl,
                    Some(&proof)
                )
                .unwrap(),
            Status::Current
        ));
        assert!(leases.expires(a, user, &id).is_none());
        assert_eq!(leases.expires(b, user, &id), Some(now + ttl));
        assert!(matches!(
            networks.check(
                &mut store,
                &mut leases,
                &dir,
                &id,
                b,
                now,
                ttl,
                Some(&proof)
            ),
            Err(RenewalError::Stale)
        ));
        fs::remove_dir_all(dir).unwrap();
    }
}
