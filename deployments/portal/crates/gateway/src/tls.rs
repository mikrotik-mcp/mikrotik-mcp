//! Serve the installed chain while an HTTP-01 order renews it in the background.
use crate::{audit::publish, redirect::PortalRedirect};
use anyhow::{anyhow, ensure, Context, Result};
use instant_acme::{
    Account, AuthorizationStatus, ChallengeType, Identifier, LetsEncrypt, NewAccount, NewOrder,
    OrderStatus, RetryPolicy,
};
use rustls::{
    pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer},
    server::{ClientHello, ResolvesServerCert, ResolvesServerCertUsingSni},
    sign::CertifiedKey,
    ServerConfig,
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use x509_parser::prelude::{FromDer, X509Certificate};

#[derive(Serialize, Deserialize)]
struct Pair {
    certificate: String,
    key: String,
}
impl Pair {
    fn load(cert: &Path, key: &Path) -> Result<Self> {
        Ok(Self {
            certificate: fs::read_to_string(cert)?,
            key: fs::read_to_string(key)?,
        })
    }
    fn validate(&self, hostname: &str) -> Result<(ResolvesServerCertUsingSni, i64)> {
        let chain = CertificateDer::pem_slice_iter(self.certificate.as_bytes())
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let leaf = chain.first().context("empty certificate chain")?;
        let (_, cert) = X509Certificate::from_der(leaf.as_ref())
            .map_err(|_| anyhow!("invalid leaf certificate"))?;
        let expiry = cert.validity().not_after.timestamp();
        ensure!(
            cert.validity().not_before.timestamp() <= unix(),
            "certificate not yet valid"
        );
        let key = PrivateKeyDer::from_pem_slice(self.key.as_bytes())?;
        let ck =
            CertifiedKey::from_der(chain, key, &rustls::crypto::aws_lc_rs::default_provider())?;
        let mut resolver = ResolvesServerCertUsingSni::new();
        resolver.add(hostname, ck)?;
        Ok((resolver, expiry))
    }
}
fn unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
#[derive(Debug, Default)]
pub struct Certificates {
    current: RwLock<Option<(ResolvesServerCertUsingSni, i64)>>,
    challenge: RwLock<Option<(String, String)>>,
}
impl ResolvesServerCert for Certificates {
    fn resolve(&self, hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        let guard = self.current.read().ok()?;
        let (resolver, expiry) = guard.as_ref()?;
        (*expiry > unix())
            .then(|| resolver.resolve(hello))
            .flatten()
    }
}
impl Certificates {
    pub fn configuration(self: &Arc<Self>) -> Result<ServerConfig> {
        Ok(ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()?
        .with_no_client_auth()
        .with_cert_resolver(self.clone()))
    }
    pub fn fixed(host: &str, dir: &Path) -> Result<Arc<Self>> {
        let state = Self::default();
        let pair = Pair::load(&dir.join("server.crt"), &dir.join("server.key"))?.validate(host)?;
        ensure!(pair.1 > unix(), "expired fixed certificate");
        *state.current.write().unwrap() = Some(pair);
        Ok(Arc::new(state))
    }
    pub fn ready(&self) -> bool {
        self.current
            .read()
            .unwrap()
            .as_ref()
            .is_some_and(|(_, end)| *end > unix())
    }
    pub fn challenge(&self, path: &str) -> Option<String> {
        let token = path.strip_prefix("/.well-known/acme-challenge/")?;
        self.challenge
            .read()
            .unwrap()
            .as_ref()
            .filter(|(expected, _)| expected == token)
            .map(|(_, value)| value.clone())
    }
}
pub struct Manager {
    pub certificates: Arc<Certificates>,
    host: String,
    dir: PathBuf,
    email: Option<String>,
}
impl Manager {
    pub fn open(host: &str, dir: &Path, email: Option<String>) -> Result<Self> {
        PortalRedirect::new(host, "443").map_err(|e| anyhow!(e))?;
        let metadata = fs::symlink_metadata(dir)?;
        ensure!(metadata.is_dir(), "expected ACME storage directory");
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
        let store = dir.join(format!("{host}.tls.json"));
        let pair: Option<Pair> = match fs::read(store) {
            Ok(raw) => Some(serde_json::from_slice(&raw)?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let legacy = dir
                    .join("certificates/acme-v02.api.letsencrypt.org-directory")
                    .join(host);
                match fs::metadata(legacy.join(format!("{host}.crt"))) {
                    Ok(_) => Some(Pair::load(
                        &legacy.join(format!("{host}.crt")),
                        &legacy.join(format!("{host}.key")),
                    )?),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => None,
                    Err(e) => return Err(e.into()),
                }
            }
            Err(e) => return Err(e.into()),
        };
        let certificates = Arc::new(Certificates::default());
        if let Some(pair) = pair {
            *certificates.current.write().unwrap() = Some(pair.validate(host)?);
        }
        Ok(Self {
            certificates,
            host: host.into(),
            dir: dir.into(),
            email,
        })
    }
    async fn account(&self) -> Result<Account> {
        let name = "acme-account-v1.json";
        match fs::read(self.dir.join(name)) {
            Ok(data) => Ok(Account::builder()?
                .from_credentials(serde_json::from_slice(&data)?)
                .await?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let email = self
                    .email
                    .as_ref()
                    .filter(|s| !s.is_empty())
                    .map(|s| format!("mailto:{s}"));
                let contact: Vec<&str> = email.as_deref().into_iter().collect();
                let (account, credentials) = Account::builder()?
                    .create(
                        &NewAccount {
                            contact: &contact,
                            terms_of_service_agreed: true,
                            only_return_existing: false,
                        },
                        LetsEncrypt::Production.url().into(),
                        None,
                    )
                    .await?;
                publish(&self.dir, name, &serde_json::to_vec(&credentials)?)?;
                Ok(account)
            }
            Err(e) => Err(e.into()),
        }
    }
    async fn renew(&self) -> Result<()> {
        self.renew_with(self.account().await?).await
    }
    async fn renew_with(&self, account: Account) -> Result<()> {
        let ids = [Identifier::Dns(self.host.clone())];
        let mut order = account.new_order(&NewOrder::new(&ids)).await?;
        let mut auths = order.authorizations();
        while let Some(auth) = auths.next().await {
            let mut auth = auth?;
            if auth.status == AuthorizationStatus::Valid {
                continue;
            }
            ensure!(
                auth.status == AuthorizationStatus::Pending,
                "unexpected ACME authorization state"
            );
            let mut c = auth
                .challenge(ChallengeType::Http01)
                .context("HTTP-01 unavailable")?;
            *self.certificates.challenge.write().unwrap() =
                Some((c.token.clone(), c.key_authorization().as_str().to_owned()));
            c.set_ready().await?;
        }
        ensure!(
            order.poll_ready(&RetryPolicy::default()).await? == OrderStatus::Ready,
            "ACME order rejected"
        );
        let key = order.finalize().await?;
        let pair = Pair {
            certificate: order.poll_certificate(&RetryPolicy::default()).await?,
            key,
        };
        let checked = pair.validate(&self.host)?;
        ensure!(checked.1 > unix(), "new certificate expired");
        publish(
            &self.dir,
            &format!("{}.tls.json", self.host),
            &serde_json::to_vec(&pair)?,
        )?;
        *self.certificates.current.write().unwrap() = Some(checked);
        Ok(())
    }
    pub async fn run(self) {
        let mut retry = Duration::from_secs(60);
        loop {
            let expiry = self
                .certificates
                .current
                .read()
                .unwrap()
                .as_ref()
                .map_or(0, |(_, end)| *end);
            if expiry - unix() > 30 * 86400 {
                tokio::time::sleep(Duration::from_secs(12 * 3600)).await;
                continue;
            }
            let result = tokio::time::timeout(Duration::from_secs(300), self.renew()).await;
            *self.certificates.challenge.write().unwrap() = None;
            if matches!(result, Ok(Ok(()))) {
                retry = Duration::from_secs(60);
                tokio::time::sleep(Duration::from_secs(12 * 3600)).await;
            } else {
                eprintln!("ACME renewal failed; retry in {} seconds", retry.as_secs());
                tokio::time::sleep(retry).await;
                retry = (retry * 2).min(Duration::from_secs(3600));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{audit::nonce, listener::Web};

    #[test]
    fn acme_client_can_select_a_tls_provider() {
        Account::builder().expect("ACME must initialize before certificate renewal");
    }

    #[tokio::test]
    #[ignore = "requires local Pebble with HTTP-01 validation on port 5002"]
    async fn pebble_issues_and_restores_chain() {
        let dir = std::env::temp_dir().join(nonce().unwrap());
        std::fs::create_dir(&dir).unwrap();
        let host = "wa-bench.example.net";
        let manager = Manager::open(host, &dir, None).unwrap();
        let listener = tokio::net::TcpListener::bind("0.0.0.0:5002").await.unwrap();
        let web = Arc::new(Web {
            host: host.into(),
            redirect: PortalRedirect::new(host, "443").unwrap(),
            certificates: manager.certificates.clone(),
            portal: Arc::new(|_, _| unreachable!()),
        });
        let task = tokio::spawn(web.listen(listener, false));
        let (account, _) = Account::builder_with_root(std::env::var("PEBBLE_ROOT").unwrap())
            .unwrap()
            .create(
                &NewAccount {
                    contact: &[],
                    terms_of_service_agreed: true,
                    only_return_existing: false,
                },
                "https://localhost:14000/dir".into(),
                None,
            )
            .await
            .unwrap();
        manager.renew_with(account).await.unwrap();
        assert!(manager.certificates.ready());
        assert!(Manager::open(host, &dir, None)
            .unwrap()
            .certificates
            .ready());
        task.abort();
        std::fs::remove_dir_all(dir).unwrap();
    }
}
