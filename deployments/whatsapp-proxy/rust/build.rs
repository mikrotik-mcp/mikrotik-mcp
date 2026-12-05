use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
fn main() {
    let path = "templates/login.html";
    println!("cargo:rerun-if-changed={path}");
    let html = std::fs::read_to_string(path).unwrap().replace("\r\n", "\n");
    let script = html
        .split_once("<script>")
        .unwrap()
        .1
        .split_once("</script>")
        .unwrap()
        .0;
    assert!(
        !script.contains("{{") && !script.contains("{%"),
        "CSP requires a static inline script"
    );
    println!(
        "cargo:rustc-env=PORTAL_SCRIPT_HASH={}",
        STANDARD.encode(Sha256::digest(script.as_bytes()))
    );
}
