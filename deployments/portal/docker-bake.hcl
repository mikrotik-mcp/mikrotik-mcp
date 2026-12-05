group "default" {
  targets = ["portal", "socks5", "telegram"]
}

target "portal" {
  context = "."
  target  = "portal"
  tags    = ["mikrotik-portal-atlas:local"]
}

variable "PORTAL_VERSION" {
  default = "1.4.1"
}

target "portal-release" {
  inherits  = ["portal"]
  platforms = ["linux/amd64", "linux/arm64"]
  tags      = ["docker.io/alimaster/mikrotik-portal-atlas:${PORTAL_VERSION}"]
}

target "socks5" {
  context = "."
  target  = "socks5"
  tags    = ["mikrotik-socks5-access:local"]
}

target "telegram" {
  context = "."
  target  = "telegram"
  tags    = ["mikrotik-telemt-usage:local"]
}
