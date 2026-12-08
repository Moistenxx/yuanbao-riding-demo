// Both pages contain the same catalogue. Transfer references to its embedded artwork.
function catalogCodec(seed) {
  const images = new Set();
  JSON.stringify(seed, (_, v) => { if (typeof v === 'string' && v.startsWith('data:')) images.add(v); return v; });
  const ordered = [...images].sort();
  const refs = new Map(ordered.map((v, i) => [v, 'asset:' + i]));
  return {
    pack: value => JSON.parse(JSON.stringify(value, (_, v) => refs.get(v) ?? v)),
    unpack: value => JSON.parse(JSON.stringify(value), (_, v) => typeof v === 'string' && /^asset:[0-9]+$/.test(v) ? ordered[Number(v.slice(6))] : v),
  };
}

function sharedStore(seed, admin) {
  const codec = catalogCodec(seed);
  let current, version = -1, base, auth;
  async function request(path, options = {}) {
    const headers = { 'X-Demo-Key': auth, ...options.headers };
    const res = await fetch(base + path, { ...options, headers, cache: 'no-store', signal: AbortSignal.timeout(25000) });
    if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || '共享服务连接失败，请重试。'), { status: res.status });
    return res.status === 204 ? null : res.json();
  }
  const endpoint = admin ? '/admin' : '/guest';
  function accept(packet, notify) {
    if (!packet || packet.version <= version) return;
    const portable = JSON.parse(JSON.stringify(packet.state), (_, v) => typeof v === 'string' && v.startsWith('shared-media:') ? base + '/media/' + v.slice(13) : v);
    current = codec.unpack(portable);
    version = packet.version;
    if (notify) window.dispatchEvent(new Event('shared-update'));
  }
  async function refresh(notify = true) { accept(await request(endpoint + '?since=' + version), notify); }
  function connection(online) {
    let banner = document.getElementById('shared-connection');
    if (!banner) { banner = document.createElement('div'); banner.id = 'shared-connection'; banner.setAttribute('role', 'status'); banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#fff0cd;color:#542d04;padding:8px;text-align:center'; document.body.append(banner); }
    banner.hidden = online; banner.textContent = online ? '' : '共享服务连接中断，正在重连…';
  }
  async function locate() {
    const url = new URL('shared/endpoint.json', document.baseURI);
    const cfg = await fetch(url, { cache:'reload' }).then(r => r.json());
    if (base && cfg.api !== base) version = -1;
    base = cfg.api;
  }
  async function start() {
    await locate();
    if (admin) {
      const supplied = new URLSearchParams(location.hash.slice(1)).get('key');
      auth = supplied || sessionStorage.getItem('yuanbao-admin');
      if (!auth) throw new Error('请使用带管理密钥的运营工作台链接。');
      await refresh(false);
      sessionStorage.setItem('yuanbao-admin', auth);
      if (supplied) history.replaceState(null, '', location.pathname + location.search);
    } else {
      auth = localStorage.getItem('yuanbao-visitor') || crypto.randomUUID() + crypto.randomUUID();
      localStorage.setItem('yuanbao-visitor', auth);
      await refresh(false);
    }
    async function poll() {
      try { if (!document.hidden) { await refresh(); connection(true); } } catch { connection(false); await locate().catch(() => {}); }
      setTimeout(poll, 1800);
    }
    setTimeout(poll, 1800);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().then(() => connection(true)).catch(() => connection(false)); });
  }
  async function command(action, args) {
    const id = crypto.randomUUID();
    const body = JSON.stringify({ action, args, id });
    const send = () => request('/guest', { method:'POST', body });
    let packet;
    try { packet = await send(); } catch (e) { if (e.status) throw e; packet = await send(); }
    accept(packet, false); return structuredClone(current);
  }
  async function update(edit) {
    if (!admin) throw new Error('需要运营权限。');
    const candidate = edit(structuredClone(current));
    const body = JSON.stringify({ version, state: codec.pack(candidate) }, (_, v) => typeof v === 'string' && v.startsWith(base + '/media/') ? 'shared-media:' + v.slice(base.length + 7) : v);
    try { accept(await request('/admin', { method:'POST', body }), false); }
    catch (e) { if (e.status === 409) await refresh(); throw e; }
    return structuredClone(current);
  }
  async function upload(file) {
    const { url } = await request('/media', { method:'POST', headers:{ 'Content-Type':file.type }, body:file });
    return base + url;
  }
  return { start, read:() => structuredClone(current), update, command, upload };
}
