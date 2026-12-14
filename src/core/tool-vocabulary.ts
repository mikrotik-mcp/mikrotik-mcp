/**
 * Translate networking terminology into catalog vocabulary. These are concepts,
 * independent of the operation, tool names, catalog membership and model.
 * Keep the original text for vector inference, CLI parsing and exact matches.
 */
const phrases: [RegExp, string][] = [
  [/\b(?:point to point protocol|ppp) over ethernet\b/gi, "pppoe"],
  [/\bbroadband (?:dial(?:l?er| up)|login)\b/gi, "pppoe"],
  [/\bvirtual routing (?:(?:and|&) )?forwarding\b/gi, "vrf"],
  [/\bvirtual router redundancy(?: protocol)?\b/gi, "vrrp"],
  [/\bvirtual (?:lan|local area network)s?\b/gi, "vlan"],
  [/\b(?:link aggregation|bond(?:ed|ing)? multiple links)\b/gi, "bonding"],
  [/\bpower over ethernet\b/gi, "poe"],
  [
    /\b(?:dynamic host configuration(?: protocol)?|dynamic (?:ip )?address (?:assignment|allocation))\b/gi,
    "dhcp",
  ],
  [/\b(?:network )?address translation\b/gi, "nat"],
  [/\b(?:access point names?|(?:cellular|lte) access points?|access points? lte)\b/gi, "lte apn"],
  [/\b(?:cellular|mobile broadband)\b/gi, "lte"],
  [/\b(?:windows file sharing|server message block)\b/gi, "smb"],
  [/\bnetwork time(?: protocol)?\b/gi, "ntp"],
  [/\bsecure shell\b/gi, "ssh"],
  [/\bborder gateway protocol\b/gi, "bgp"],
  [/\bopen shortest path first\b/gi, "ospf"],
  [/\bsecurity associations?\b/gi, "sa"],
  [/\b(ipv[46]) forwarding table\b/gi, "$1 routes"],
  [/\b(?:automatic|dynamic) ip(?:v4)?(?: address(?:ing)?)?\b/gi, "dhcp client"],
  [/\b(?:dhcp service|service dhcp)\b/gi, "dhcp server"],
  [/\b(?:scheduled (?:tasks?|jobs?)|jobs? scheduled)\b/gi, "scheduler"],
  [/\b(?:queueing|queuing) disciplines?\b/gi, "queue types"],
  [/\b(?:running|executing) scripts?\b/gi, "script jobs"],
  [
    /\b(?:log(?:ging)? (?:destinations?|targets?)|(?:send|forward|ship) (?:\w+ ){0,2}logs?)\b/gi,
    "logging actions",
  ],
  [/\b(?:announc(?:e[ds]?|ing)|advertis(?:e|ing)) (?:bgp )?prefixes\b/gi, "bgp advertisements"],
  [/\btime zone\b/gi, "timezone"],
  [/\binterface groups?\b/gi, "interface list"],
  [/\b(?:separate|distinct|individual) mac(?:s| addresses)?\b/gi, "macvlan"],
  [/\b(?:(?:router|device) (?:name|hostname)|identify itself)\b/gi, "system identity"],
  [/\baddress pools\b/gi, "ip pools"],
  [/\b(?:upstream|configured) (?:name servers?|dns servers?)\b/gi, "dns settings"],
  [/\b(?:logged in|signed in)\b/gi, "active users"],
  [/\b(?:supply voltage|board temperature)\b/gi, "system health"],
  [/\b(?:free ram|cpu load)\b/gi, "system resources"],
  [/\b(?:static|manual(?:ly)?(?: defined)?) (?:hostnames?|dns)\b/gi, "static dns"],
  [/\b(?:domain name system|name servers?|name resolution|hostname records?)\b/gi, "dns"],
];

// Token boundaries matter here: e.g. a bridge (پل) must not match a platform (پلتفرم).
const fa = new Map<string, string>([
  ["هشدار", "alert"],
  ["اخطار", "alert"],
  ["قبلا", "history"],
  ["تاریخچه", "history"],
  ["قانون", "rule"],
  ["قوانین", "rules"],
  ["خطا", "error"],
  ["شمارنده", "counters"],
  ["قابلیت", "capabilities"],
  ["پشتیبانی", "support"],
  ["دستگاه", "device"],
  ["اترنت", "ethernet"],
  ["درگاه", "port"],
  ["رابط", "interface"],
  ["پورت", "port"],
  ["گروه", "group"],
  ["عضو", "member"],
  ["اعضا", "members"],
  ["اعضای", "members"],
  ["عضویت", "membership"],
  ["تجمیع", "bonding"],
  ["افزونگی", "redundancy"],
  ["پل", "bridge"],
  ["بریج", "bridge"],
  ["تونل", "tunnel"],
  ["مک", "mac"],
  ["مودم", "modem"],
  ["سیمکارت", "lte"],
  ["وایفای", "wifi"],
  ["بیسیم", "wireless"],
  ["فرستنده", "radio"],
  ["کشور", "country"],
  ["پروفایل", "profile"],
  ["امنیتی", "security"],
  ["مجوز", "access"],
  ["دسترسی", "access"],
  ["فیلتر", "filter"],
  ["چندپخشی", "multicast"],
  ["کلاینت", "client"],
  ["سرور", "server"],
  ["سرویس", "service"],
  ["تراشه", "chip"],
  ["سوییچ", "switch"],
  ["سوئیچ", "switch"],
  ["آدرس", "address"],
  ["نشانی", "address"],
  ["مخزن", "pool"],
  ["اتصال", "connection"],
  ["رهگیری", "tracking"],
  ["تنظیمات", "settings"],
  ["اشتراک", "sharing"],
  ["فایل", "file"],
  ["ویندوز", "windows"],
  ["رکورد", "record"],
  ["ثابت", "static"],
  ["فعال", "active"],
  ["تخصیص", "assignment"],
  ["خودکار", "automatic"],
  ["مسیر", "route"],
  ["مسیریابی", "routing"],
  ["فایروال", "firewall"],
  ["گزارش", "logs"],
  ["کاربر", "user"],
  ["کاربران", "users"],
  ["همتا", "peer"],
  ["گواهی", "certificate"],
  ["نسخه پشتیبان", "backup"],
  ["شبکه مجازی", "vlan"],
  ["تجمیع لینک", "bonding"],
  ["افزونگی مسیریاب", "vrrp"],
  ["مک مستقل", "macvlan"],
  ["مجوز دسترسی", "access list"],
  ["گروه رابط", "interface list"],
  ["گروه منطقی", "interface list"],
  ["شبکه محلی", "lan"],
  ["نقاط دسترسی", "access point"],
  ["ترجمه آدرس", "nat"],
  ["تغذیه روی کابل", "poe"],
  ["شماره گیری", "dialer"],
  ["پهن باند", "broadband"],
  ["نسخه چهار", "ipv4"],
  ["نسخه شش", "ipv6"],
  ["پروتکل اینترنت", "ip"],
  ["آی پی", "ip"],
  ["دیواره آتش", "firewall"],
  ["مجازی مسیریابی", "vrf"],
  ["تخصیص پویا", "dhcp"],
  ["سرویس تخصیص پویا", "dhcp server"],
  ["نام دامنه", "dns"],
]);

/** Prefer multiword terms, retaining any Latin protocol names in a mixed request. */
function persianTerms(text: string) {
  const tokens = text
    .replaceAll("ي", "ی")
    .replaceAll("ك", "ک")
    .replace(/[\u064B-\u065F]/gu, "")
    .replace(/(وای|بی|سیم)[\s‌]+(فای|سیم|کارت)/gu, "$1$2")
    .replace(/‌?ها(?:یی|ی)?(?=$|[\s،؟])/gu, "")
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean)
    .slice(0, 64);
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (/^[a-z0-9]+$/i.test(token)) {
      words.push(token);
      continue;
    }
    for (let n = Math.min(3, tokens.length - i); n > 0; n--) {
      const phrase = tokens.slice(i, i + n).join(" ");
      const match = fa.get(phrase) ?? fa.get(phrase.replace(/ی$/u, ""));
      if (match) {
        words.push(match);
        i += n - 1;
        break;
      }
    }
  }
  return words.join(" ");
}

export function catalogTerms(query: string) {
  if (query.includes("_") || query.trimStart().startsWith("/")) return query;
  let terms = /[\u0600-\u06FF]/u.test(query) ? persianTerms(query) : query;
  terms = terms.replace(/[-‐‑–\s]+/g, " ");
  for (const [phrase, alias] of phrases) terms = terms.replace(phrase, alias);
  return terms;
}
