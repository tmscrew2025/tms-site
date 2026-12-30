// 剪輯站設定。三個欄位都不是密碼，可以放在網站裡。
// 沒有登入、或沒被你分享資料夾的人，看不到任何影片。
export const CONFIG = {
  // Google 用戶端 ID，長得像 1234-abc.apps.googleusercontent.com
  clientId: '941345575956-697me0q2ig96unme71mcfi9t38j76d9h.apps.googleusercontent.com',
  // 毛片與音樂資料夾。寫「name:資料夾名稱」，登入後才去雲端找。
  // 這個專案是公開的：資料夾若設成「知道連結的人都能看」，千萬不要把網址寫在這裡。
  rawFolder: 'name:各種影片',
  musicFolder: 'name:！！！music',
  // 只認這個帳號擁有的資料夾，避免找到同名的
  owner: 'tmscrew2025@gmail.com',
};
