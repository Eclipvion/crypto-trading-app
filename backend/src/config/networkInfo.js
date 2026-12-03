const os = require('node:os');

const VIRTUAL_ADAPTER_RE = /(wsl|vethernet|hyper-v|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier)/i;

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const primary = [];
  const secondary = [];

  for (const [name, list] of Object.entries(interfaces || {})) {
    if (!Array.isArray(list)) continue;
    const isVirtual = VIRTUAL_ADAPTER_RE.test(name);

    for (const iface of list) {
      if (!iface || iface.internal) continue;
      const family = iface.family === 4 || iface.family === 'IPv4' ? 'IPv4' : 'IPv6';
      if (family !== 'IPv4') continue;
      if (!iface.address || iface.address.startsWith('169.254.')) continue;

      const entry = { name, address: iface.address };
      if (!isVirtual) {
        primary.push(entry);
      } else {
        secondary.push(entry);
      }
    }
  }

  return primary.length > 0 ? primary : secondary;
}

module.exports = {
  getLanAddresses,
};
