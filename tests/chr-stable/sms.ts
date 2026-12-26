import assert from "node:assert/strict";
import { createConnection } from "node:net";
import { once } from "node:events";
import { call, q, rejected } from "./lab";

// Only QEMU's second UART connects to this local AT endpoint. No cellular network.
assert.match(await q("/port print terse where name=serial1"), /name=serial1 used-by= /);
const modem = createConnection("/tmp/modem.sock");
await once(modem, "connect");
let buffer = "",
  reject = false;
const submissions: string[] = [];
modem.on("data", (chunk: Buffer) => {
  buffer += chunk.toString("latin1");
  if (buffer.endsWith("\x1A")) {
    submissions.push(buffer.slice(0, -1));
    modem.write(reject ? "\r\n+CMS ERROR: 500\r\n" : "\r\n+CMGS: 1\r\n\r\nOK\r\n");
    buffer = "";
  } else if (buffer.endsWith("\r")) {
    const command = buffer.trim();
    buffer = "";
    if (command === "AT+CMGS=16") modem.write("\r\n> ");
    else if (command === "AT+CPIN?") modem.write("\r\n+CPIN: READY\r\n\r\nOK\r\n");
    else if (["AT E0 V1", "AT+CNMI=1,1,0,1,0", "AT+CMGF=0"].includes(command))
      modem.write("\r\nOK\r\n");
    else modem.write("\r\nERROR\r\n");
  }
});
const port = "serial1",
  number = "+12025550123";
await call(
  "update_sms_settings",
  { port, allowed_number: number, receive_enabled: false },
  /allowed-number:\s*\+12025550123/,
);
assert.match(await q("/tool sms print"), /receive-enabled:\s*no\s+port:\s*serial1/);
const args = { phone_number: number, port, message: "ABC" };
await call("send_sms", args, /SMS sent to \+12025550123/);
// SMS-SUBMIT, international number in semi-octets and GSM 7-bit packed ABC.
const pdu = "0021000B912120550521F300110341E110";
assert.deepEqual(submissions, [pdu]);
reject = true;
await rejected("send_sms", args, /\+CMS ERROR: 500/);
assert.deepEqual(submissions, [pdu, pdu]);
modem.destroy();
process.exit(0);
