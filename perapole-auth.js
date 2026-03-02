/**
 * Content script on *.perapole.com - detects when user is logged in
 * and notifies the background to capture the session cookie.
 */

(function () {
  function isLoggedIn() {
    return document.cookie.includes("perapole_session_v3");
  }

  function notifyLogin() {
    chrome.runtime.sendMessage({ type: "perapole_login_detected" });
  }

  function check() {
    if (isLoggedIn()) notifyLogin();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", check);
  } else {
    check();
  }

  const observer = new MutationObserver(check);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  setTimeout(check, 500);
  setTimeout(check, 2000);
})();
