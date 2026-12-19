//! Render with HTML autoescaping for both text and quoted attributes.
use crate::redirect::PortalRedirect;
use minijinja::Environment;
use serde::Serialize;
use std::sync::LazyLock;

static TEMPLATES: LazyLock<Environment<'static>> = LazyLock::new(|| {
    let mut env = Environment::new();
    env.add_template("login.html", include_str!("../templates/login.html"))
        .expect("invalid embedded login template");
    env
});
#[derive(Serialize)]
pub struct Endpoint {
    host: String,
    chat: u16,
    media: u16,
    link: String,
}
impl Endpoint {
    pub fn new(host: &str, chat: u16, media: u16) -> Result<Self, &'static str> {
        PortalRedirect::new(host, "443")?;
        if chat == 0 || media == 0 || chat == media {
            return Err("invalid WhatsApp public ports");
        }
        Ok(Self {
            host: host.into(),
            chat,
            media,
            link: format!(
                "https://wa.me/proxy?chatPort={chat}&chatTLS={}&host={host}&mediaPort={media}",
                chat == 443
            ),
        })
    }
}
#[derive(Default, Serialize)]
pub struct DeviceRow {
    pub label: String,
    pub signedinat: String,
    pub expiresat: String,
    pub current: bool,
    pub remembered: bool,
    pub active: bool,
}
#[derive(Serialize)]
pub struct Form<'a> {
    pub devices: &'a [DeviceRow],
    pub peerip: std::net::IpAddr,
    pub token: &'a str,
    pub retry: bool,
    pub denied: bool,
    pub forget: bool,
    pub remembered: bool,
    pub rememberunavailable: bool,
    pub username: &'a str,
    pub expiry: &'a str,
    pub endpoint: &'a Endpoint,
}
impl Form<'_> {
    pub fn render(&self) -> Result<String, minijinja::Error> {
        TEMPLATES
            .get_template("login.html")?
            .render(minijinja::value::Serde(self))
    }
}
#[test]
fn renders_authenticated_devices_and_escapes_account_input() {
    let endpoint = Endpoint::new("wa.example.net", 443, 587).unwrap();
    let rows = [DeviceRow {
        label: "Device <one>".into(),
        ..Default::default()
    }];
    let form = Form {
        devices: &rows,
        peerip: "192.0.2.1".parse().unwrap(),
        token: "abc",
        retry: false,
        denied: false,
        forget: false,
        remembered: true,
        rememberunavailable: false,
        username: "<guest>",
        expiry: "today",
        endpoint: &endpoint,
    };
    let html = form.render().unwrap();
    assert!(html.contains("Device &lt;one&gt;"));
    assert!(html.contains("&lt;guest&gt;"));
    assert!(!html.contains("<guest>"));
}
