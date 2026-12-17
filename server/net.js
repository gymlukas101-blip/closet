// Which of this computer's addresses a phone can reach.
//   lanAddresses()  the Wi-Fi / Ethernet address, for a phone on the same Wi-Fi
//   awayAddress()   the Tailscale address, for a phone anywhere (both devices signed in to the same Tailscale account)
import os from "node:os";

// virtual adapters (VirtualBox, VMware, Hyper-V, WSL, Docker, VPNs) are skipped for the Wi-Fi link, and Wi-Fi or Ethernet goes first
const VIRTUAL = /virtual|vbox|vmnet|vmware|hyper-v|vethernet|wsl|docker|veth|br-|tailscale|zerotier|utun|tun|tap|loopback/i;
const REAL = /wi-?fi|wlan|wireless|^en\d|^eth|ethernet/i;
// Tailscale gives every device an address in 100.64.0.0/10 (100.64.x.x to 100.127.x.x)
const TAILNET = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
const TAIL_NAME = /tailscale|^utun|^tun|^ts/i;

export function lanAddresses(nets = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(nets)) {
    if (VIRTUAL.test(name)) continue;
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && !/^169\.254\./.test(a.address) && !/^192\.168\.56\./.test(a.address) && !TAILNET.test(a.address)) out.push({ name, address: a.address });
  }
  out.sort((a, b) => (REAL.test(b.name) ? 1 : 0) - (REAL.test(a.name) ? 1 : 0));
  return out.map((x) => x.address);
}

export function awayAddress(nets = os.networkInterfaces()) {
  for (const [name, list] of Object.entries(nets)) {
    if (!TAIL_NAME.test(name)) continue;
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && TAILNET.test(a.address)) return a.address;
  }
  return null;
}
