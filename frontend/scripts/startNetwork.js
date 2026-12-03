const os = require('node:os');

process.env.HOST = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT) || 3000;

const VIRTUAL_ADAPTER_RE = /(wsl|vethernet|hyper-v|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier)/i;
const interfaces = os.networkInterfaces() || {};
const lanUrls = [];

for (const [name, list] of Object.entries(interfaces)) {
  if (!Array.isArray(list)) continue;
  const isVirtual = VIRTUAL_ADAPTER_RE.test(name);
  for (const iface of list) {
    if (!iface || iface.internal) continue;
    const isIpv4 = iface.family === 4 || iface.family === 'IPv4';
    if (!isIpv4 || !iface.address || iface.address.startsWith('169.254.')) continue;
    lanUrls.push({ name, address: iface.address, isVirtual });
  }
}

const realLan = lanUrls.filter((x) => !x.isVirtual);
const displayList = realLan.length > 0 ? realLan : lanUrls;

console.log('\n============================================================');
console.log(' Eclipvion Trade — Network LAN & Local Dev Launcher');
console.log(`  ➜ Local:            http://localhost:${port}`);
for (const item of displayList) {
  console.log(`  ➜ On Your Network:  http://${item.address}:${port}  (${item.name})`);
}
console.log('============================================================\n');

require('react-scripts/scripts/start');
