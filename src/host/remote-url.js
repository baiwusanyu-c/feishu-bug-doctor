/**
 * Parse git remote URLs (https / ssh / scp-like) and route to a code platform.
 *    codeup.aliyun.com -> yunxiao   (orgId = first path segment; repo = rest of the path)
 *    github.com        -> github    (repo = owner/name)
 *    anything else     -> unsupported
 *
 * The returned `remoteUrl` is sanitized: embedded userinfo (possible token) is removed.
 */
export function parseRemoteUrl(remoteUrl) {
  const raw = String(remoteUrl ?? '').trim();
  const empty = {
    remoteUrl: raw,
    host: '',
    platform: 'unsupported',
    orgId: null,
    repo: null,
    owner: null,
    repoName: null,
  };
  if (!raw) return empty;
  let host;
  let pathname;
  let scheme;
  try {
    const scp = /^(?:[^@\s/]+@)?([^:/\s]+):(.+)$/.exec(raw);
    if (scp && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) && !/^[A-Za-z]:[\\/]/.test(raw)) {
      host = scp[1];
      pathname = scp[2];
      scheme = 'ssh';
    } else {
      const url = new URL(raw);
      host = url.hostname;
      pathname = url.pathname;
      scheme = url.protocol.replace(/:$/, '');
      // Strip credentials/query/fragment for display and storage.
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      remoteUrl = url.toString();
    }
  } catch {
    return { ...empty, remoteUrl: raw };
  }
  let cleanPath = String(pathname).replace(/^\/+/, '').replace(/\/+$/, '');
  cleanPath = cleanPath.replace(/\.git$/i, '');
  const segments = cleanPath
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  const hostLower = host.toLowerCase();
  let platform = 'unsupported';
  let orgId = null;
  let repo = cleanPath || null;
  let owner = null;
  let repoName = segments.length ? segments[segments.length - 1] : null;
  if (hostLower === 'codeup.aliyun.com' || hostLower.endsWith('.codeup.aliyun.com')) {
    platform = 'yunxiao';
    orgId = segments[0] ?? null;
    repo = segments.slice(1).join('/') || null;
    owner = orgId;
  } else if (hostLower === 'github.com' || hostLower.endsWith('.github.com')) {
    platform = 'github';
    owner = segments[0] ?? null;
    repoName = segments[1] ?? null;
    repo = owner && repoName ? `${owner}/${repoName}` : null;
    orgId = null;
  }
  const displayUrl = scheme === 'ssh' && /^[^@\s]+@/.test(raw) ? `ssh://${raw}` : remoteUrl;
  return {
    remoteUrl: displayUrl,
    host,
    platform,
    orgId,
    repo,
    owner,
    repoName,
  };
}

/** True when the URL parses to an http(s) protocol (used only for diagnostics). */
export function isHttpRemote(remoteUrl) {
  return /^https?:\/\//i.test(String(remoteUrl ?? ''));
}
