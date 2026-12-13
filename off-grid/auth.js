// ===== חיבור לשרת (Supabase) — כניסה אמיתית; ההרשאות נבדקות בשרת =====
// משותף ל-index.html ול-reports_log.html. כתובות תהליכי ה-Power Automate
// לא נמצאות כאן: הן שמורות רק בפונקציית השרת offgrid-proxy.
// The publishable key below is public by design (same key as taom-techni).
(function(){
  const SUPABASE_URL = 'https://yajugfebxmehsiegoutp.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_ciuOALr09HjUe1MnIQn3OA_XV6bQiPc';
  const FN_URL = SUPABASE_URL + '/functions/v1/offgrid-proxy';

  // קישור הצטרפות / איפוס סיסמה (נשלח ע"י מנהל המערכת): נקרא לפני שהספרייה
  // מעבדת אותו, כדי לדעת להציג טופס קביעת סיסמה.
  const hash = String(location.hash || '');
  const linkType = (/[#&]type=(invite|recovery)(&|$)/.exec(hash) || [])[1] || null;
  const linkErr = /[#&]error_code=([^&]*)/.exec(hash);
  const linkError = linkErr ? decodeURIComponent(linkErr[1]) : null;

  // מפתח אחסון נפרד, כדי שכניסה/יציאה כאן לא תשפיע על אפליקציות אחרות באותו דומיין
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { storageKey: 'offgrid-auth-token', persistSession: true, autoRefreshToken: true }
  });

  // קריאה לפונקציית השרת עם אסימון ההתחברות. זורקת שגיאה עם status אם נכשל.
  async function call(action, data){
    const { data: s } = await sb.auth.getSession();
    const token = s && s.session && s.session.access_token;
    if(!token){ const e = new Error('לא מחובר'); e.status = 401; throw e; }
    const res = await fetch(FN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify(Object.assign({ action: action }, data || {}))
    });
    let j = null;
    try { j = await res.json(); } catch(e){ /* תשובה לא תקינה */ }
    if(!res.ok || !j || j.ok !== true){
      const err = new Error((j && j.error) || ('שגיאת שרת ' + res.status));
      err.status = res.status;
      err.upstreamStatus = j && j.upstream_status;
      throw err;
    }
    return j;
  }

  async function signIn(email, password){
    const { error } = await sb.auth.signInWithPassword({ email: email, password: password });
    return error || null;
  }

  // יציאה מקומית בלבד (לא מנתקת מכשירים אחרים)
  async function signOut(){
    try { await sb.auth.signOut({ scope: 'local' }); } catch(e){ /* */ }
  }

  async function hasSession(){
    try { const { data } = await sb.auth.getSession(); return !!(data && data.session); }
    catch(e){ return false; }
  }

  // קביעת סיסמה אחרי כניסה מקישור הצטרפות
  async function setPassword(password){
    const { error } = await sb.auth.updateUser({ password: password });
    return error || null;
  }

  // מנקה את הקישור משורת הכתובת (שלא יישאר בהיסטוריה)
  function clearLink(){
    try { history.replaceState(null, '', location.pathname + location.search); } catch(e){ /* */ }
  }

  window.OG = { sb: sb, call: call, signIn: signIn, signOut: signOut, hasSession: hasSession,
    linkType: linkType, linkError: linkError, setPassword: setPassword, clearLink: clearLink };
})();
