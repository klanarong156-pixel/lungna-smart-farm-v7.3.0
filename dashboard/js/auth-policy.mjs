export const ROLES = Object.freeze(['admin', 'owner', 'operator', 'viewer']);
const SUPPORTED_PAGES = new Set(['home', 'sensors', 'water', 'devices', 'system', 'weather', 'records', 'profile', 'settings', 'connection-page', 'finance', 'alerts', 'reports', 'events']);

export function normalizeMembership(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (record.active !== true || !ROLES.includes(record.role)) return null;
  return record.role;
}

export function canOperate(role) {
  return role === 'admin' || role === 'owner' || role === 'operator';
}

export function canViewFinance(role) {
  return role === 'admin' || role === 'owner';
}

export function canManageSettings(role) {
  return role === 'admin' || role === 'owner';
}

export function canManageMqttConnection(role) {
  return role === 'admin' || role === 'owner' || role === 'operator';
}

export function mayAccessPage(role, requestedPage) {
  if (!ROLES.includes(role)) return false;
  const page = String(requestedPage || '').replace(/^#/, '');
  if (!SUPPORTED_PAGES.has(page)) return false;
  if (['system', 'connection-page'].includes(page) && !canManageMqttConnection(role)) return false;
  if (page === 'settings' && !canManageSettings(role)) return false;
  if (['finance', 'reports'].includes(page) && !canViewFinance(role)) return false;
  if (page === 'water' && role === 'viewer') return true; // read-only view; commands are separately guarded.
  return true;
}

export function roleLabel(role) {
  return ({
    admin: 'Admin · ผู้ดูแลระบบ',
    owner: 'Owner · ผู้ดูแล (บทบาทเดิม)',
    operator: 'Operator · ผู้ปฏิบัติงาน',
    viewer: 'Viewer · ผู้ชม'
  })[role] || 'ไม่มีสิทธิ์';
}
