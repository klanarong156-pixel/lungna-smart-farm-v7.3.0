import { firebaseConfig } from './firebase-config.mjs';
import * as accessPolicy from './auth-policy.mjs';

const gate = document.getElementById('authGate');
const appShell = document.getElementById('appShell');
const form = document.getElementById('authForm');
const status = document.getElementById('authStatus');
const emailInput = document.getElementById('authEmailInput');
const passwordInput = document.getElementById('authPasswordInput');
const submitButton = document.getElementById('authSubmit');
const identity = document.getElementById('authIdentity');
const identityEmail = document.getElementById('authIdentityEmail');
const identityRole = document.getElementById('authIdentityRole');
const logoutButton = document.getElementById('logoutButton');

window.SmartFarmAccessPolicy = accessPolicy;
document.body.dataset.authState = 'locked';
appShell.hidden = true;
form.hidden = false;

function updateStatus(message, state = 'info') {
  status.textContent = message;
  status.dataset.state = state;
}

function setBusy(busy) {
  submitButton.disabled = busy;
  emailInput.disabled = busy;
  passwordInput.disabled = busy;
  submitButton.textContent = busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ';
}

function safeErrorMessage(error) {
  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(error?.code)) {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  }
  if (error?.code === 'auth/too-many-requests') return 'มีการลองเข้าสู่ระบบหลายครั้งเกินไป โปรดลองอีกครั้งภายหลัง';
  if (error?.code === 'auth/network-request-failed') return 'เชื่อมต่อ Firebase ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง';
  return 'เข้าสู่ระบบไม่สำเร็จ หรือยังไม่ได้ตั้งค่า Firebase Auth/Realtime Database';
}

function showLockedGate(message = 'เข้าสู่ระบบด้วยบัญชีที่ได้รับอนุญาต', state = 'info') {
  document.body.dataset.authState = 'locked';
  delete document.body.dataset.userRole;
  gate.hidden = false;
  appShell.hidden = true;
  identity.hidden = true;
  updateStatus(message, state);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`โหลด dashboard component ไม่สำเร็จ: ${src}`));
    document.head.append(script);
  });
}

async function startFirebaseGate() {
  updateStatus('กำลังเริ่มต้น Firebase Authentication…');
  try {
    const [appSdk, authSdk, databaseSdk] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js')
    ]);
    const firebaseApp = appSdk.initializeApp(firebaseConfig);
    const auth = authSdk.getAuth(firebaseApp);
    const database = databaseSdk.getDatabase(firebaseApp);
    window.SmartFarmAuth = Object.freeze({
      getIdToken: async forceRefresh => {
        const user = auth.currentUser;
        if (!user) throw Error('ต้องเข้าสู่ระบบ Firebase ก่อนเชื่อมต่อ MQTT Gateway');
        return user.getIdToken(Boolean(forceRefresh));
      }
    });
    const { browserSessionPersistence, onAuthStateChanged, setPersistence, signInWithEmailAndPassword, signOut } = authSdk;
    const { get, onValue, ref } = databaseSdk;

    let failureMessage = '';
    let currentUid = null;
    let dashboardScriptsLoaded = false;
    let authorizationAttempt = 0;
    let stopWatchingMembership = null;

    const dashboardScripts = [
      './js/config.js?v=4.0.0',
      './js/state.js?v=2.1.0',
      './js/mqtt.js?v=4.0.0',
      './js/command-flow.js?v=2.0.0',
      './js/sensor-alerts.js?v=2.0.0',
      './js/ai-config.js?v=2.2.0',
      './js/ai-assistant.js?v=2.1.0',
      './js/app.js?v=4.0.0'
    ];

    async function loadDashboardAfterAuthorization(uid) {
      if (dashboardScriptsLoaded) return;
      for (const src of dashboardScripts) {
        if (auth.currentUser?.uid !== uid) throw new Error('บัญชีเปลี่ยนระหว่างเริ่ม Dashboard');
        await loadScript(src);
      }
      dashboardScriptsLoaded = true;
    }

    async function denyAccess(message) {
      failureMessage = message;
      stopWatchingMembership?.();
      stopWatchingMembership = null;
      document.body.dataset.authState = 'denied';
      await signOut(auth).catch(() => {});
      showLockedGate(failureMessage, 'error');
    }

    async function authorizeMember(user) {
      const attempt = ++authorizationAttempt;
      currentUid = user.uid;
      document.body.dataset.authState = 'checking';
      gate.hidden = false;
      appShell.hidden = true;
      identity.hidden = true;
      updateStatus('กำลังตรวจสอบสถานะสมาชิกและบทบาท…');
      try {
        const snapshot = await get(ref(database, `members/${user.uid}`));
        if (attempt !== authorizationAttempt || auth.currentUser?.uid !== user.uid) return;
        const role = accessPolicy.normalizeMembership(snapshot.exists() ? snapshot.val() : null);
        if (!role) {
          await denyAccess('บัญชีนี้ยังไม่มีสมาชิกที่เปิดใช้งาน หรือยังไม่ได้รับบทบาทจากเจ้าของระบบ');
          return;
        }
        document.body.dataset.userRole = role;
        identityEmail.textContent = user.email || 'บัญชีที่ได้รับอนุญาต';
        identityRole.textContent = accessPolicy.roleLabel(role);
        stopWatchingMembership?.();
        stopWatchingMembership = onValue(ref(database, `members/${user.uid}`), liveSnapshot => {
          if (auth.currentUser?.uid !== user.uid) return;
          const liveRole = accessPolicy.normalizeMembership(liveSnapshot.exists() ? liveSnapshot.val() : null);
          if (liveRole !== role) void denyAccess('สมาชิกถูกปิดใช้งานหรือมีการเปลี่ยนบทบาท โปรดติดต่อเจ้าของระบบ');
        }, () => void denyAccess('ตรวจสอบ membership แบบ realtime ไม่สำเร็จ ระบบจึงปิด Dashboard ไว้'));
        await loadDashboardAfterAuthorization(user.uid);
        if (attempt !== authorizationAttempt || auth.currentUser?.uid !== user.uid) return;
        failureMessage = '';
        document.body.dataset.authState = 'authorized';
        gate.hidden = true;
        appShell.hidden = false;
        identity.hidden = false;
      } catch (error) {
        if (attempt !== authorizationAttempt) return;
        await denyAccess(error?.code === 'PERMISSION_DENIED'
          ? 'อ่านข้อมูลสมาชิกไม่ได้ ตรวจ RTDB Rules และสถานะสมาชิกกับเจ้าของระบบ'
          : 'ตรวจสมาชิกไม่สำเร็จ ระบบจึงยังไม่เปิด Dashboard');
      }
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      failureMessage = '';
      setBusy(true);
      updateStatus('กำลังลงชื่อเข้าใช้…');
      try {
        await setPersistence(auth, browserSessionPersistence);
        await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
        passwordInput.value = '';
        updateStatus('ลงชื่อเข้าใช้แล้ว กำลังตรวจสอบสมาชิก…');
      } catch (error) {
        updateStatus(safeErrorMessage(error), 'error');
        setBusy(false);
      }
    });

    logoutButton.addEventListener('click', async () => {
      logoutButton.disabled = true;
      try {
        window.FarmMqtt?.disconnect();
        window.FarmMqtt?.clearCredentials();
        await signOut(auth);
        window.location.reload();
      } catch (_) {
        logoutButton.disabled = false;
        updateStatus('ออกจากระบบไม่สำเร็จ ลองโหลดหน้านี้ใหม่', 'error');
      }
    });

    onAuthStateChanged(auth, user => {
      authorizationAttempt += 1;
      if (!user) {
        currentUid = null;
        stopWatchingMembership?.();
        stopWatchingMembership = null;
        if (window.FarmMqtt) {
          window.FarmMqtt.disconnect();
          window.FarmMqtt.clearCredentials();
        }
        showLockedGate(failureMessage || 'เข้าสู่ระบบด้วยบัญชีที่ได้รับอนุญาต', failureMessage ? 'error' : 'info');
        setBusy(false);
        return;
      }
      if (currentUid === user.uid && document.body.dataset.authState === 'authorized') return;
      if (currentUid && currentUid !== user.uid && window.FarmMqtt) {
        window.FarmMqtt.disconnect();
        window.FarmMqtt.clearCredentials();
      }
      void authorizeMember(user);
    });
  } catch (error) {
    console.error('Firebase authentication initialization failed', error);
    showLockedGate('เริ่มต้น Firebase ไม่สำเร็จ ตรวจอินเทอร์เน็ตและการตั้งค่า Firebase แล้วโหลดหน้าใหม่', 'error');
    setBusy(false);
  }
}

void startFirebaseGate();
