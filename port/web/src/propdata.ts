import { mapSession, ensureMapSession, adminToken } from './mapdata';
import { registerCustomProp, unregisterCustomProp, persistCustomProps, type CustomPropDef } from './props3d';

/** Session id for the prop platform (same game account session as maps). */
export function propSession(): string | null { return mapSession(); }

export async function refreshProps(sessionId?: string | null): Promise<void> {
  const sid = sessionId ?? propSession();
  const token = adminToken();
  try {
    const url = sid ? `/props?sessionid=${encodeURIComponent(sid)}` : '/props';
    const res = await fetch(url, { headers: token ? { 'X-Admin-Token': token } : undefined });
    if (!res.ok) return;
    const server = await res.json();
    if (!server || typeof server !== 'object') return;
    for (const [key, value] of Object.entries(server as Record<string, unknown>)) {
      if (value && typeof value === 'object' && (value as any).name) {
        registerCustomProp(value as CustomPropDef);
      } else if (value && typeof value === 'object' && (value as any).prop) {
        registerCustomProp((value as any).prop as CustomPropDef);
      }
    }
  } catch { /* offline: keep local */ }
}

export const propsReady: Promise<void> = refreshProps();

/** Save a prop under its name; saves locally and to the server. */
export function saveProp(prop: CustomPropDef) {
  registerCustomProp(prop);
  persistCustomProps();
  const sid = propSession();
  const token = adminToken();
  fetch('/props/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
    body: JSON.stringify({ sessionid: sid, prop, ...(token ? { adminToken: token } : {}) }),
  }).then((res) => { if (!res.ok) console.warn('saveProp: server rejected the save', res.status); })
    .catch(() => {});
}

/** Upload a 3D model file (a Blender export) and get the URL the props can load. */
export async function uploadModel(file: File): Promise<{ url: string; format: 'glb' | 'gltf' | 'obj' } | null> {
  const format = (file.name.split('.').pop() || '').toLowerCase();
  if (format !== 'glb' && format !== 'gltf' && format !== 'obj') return null;
  if (file.size > 12 * 1024 * 1024) return null;
  try {
    const res = await fetch(`/prop-model/upload.${format}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.url !== 'string') return null;
    return { url: data.url, format: format as 'glb' | 'gltf' | 'obj' };
  } catch {
    return null;
  }
}

export function deleteProp(name: string) {
  unregisterCustomProp(name);
  const sid = propSession();
  const token = adminToken();
  fetch('/props/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
    body: JSON.stringify({ sessionid: sid, name, ...(token ? { adminToken: token } : {}) }),
  }).catch(() => {});
}

export async function starProp(name: string): Promise<{ stars: number; starred: boolean } | null> {
  const sid = propSession();
  if (!sid) return null;
  try {
    const res = await fetch('/props/star', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionid: sid, name }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

export async function shareProp(name: string, publicFlag: boolean, publicEdit: boolean): Promise<boolean> {
  const sid = propSession();
  const token = adminToken();
  if (!sid && !token) return false;
  try {
    const res = await fetch('/props/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
      body: JSON.stringify({ sessionid: sid, name, public: publicFlag, publicEdit, ...(token ? { adminToken: token } : {}) }),
    });
    return res.ok;
  } catch { return false; }
}

export async function listProps(q?: string): Promise<any[]> {
  const sid = propSession();
  const token = adminToken();
  const url = sid ? `/props/list?sessionid=${encodeURIComponent(sid)}${q ? `&q=${encodeURIComponent(q)}` : ''}` : `/props/list${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  try {
    const res = await fetch(url, { headers: token ? { 'X-Admin-Token': token } : undefined });
    if (!res.ok) return [];
    return await res.json();
  } catch { return []; }
}

export async function getProp(name: string): Promise<CustomPropDef | null> {
  const sid = propSession();
  const token = adminToken();
  const url = sid ? `/props/get?name=${encodeURIComponent(name)}&sessionid=${encodeURIComponent(sid)}` : `/props/get?name=${encodeURIComponent(name)}`;
  try {
    const res = await fetch(url, { headers: token ? { 'X-Admin-Token': token } : undefined });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data === 'object' && (data as any).name) {
      const p = data as CustomPropDef;
      registerCustomProp(p);
      return p;
    }
    return null;
  } catch { return null; }
}

export { ensureMapSession as ensurePropSession };