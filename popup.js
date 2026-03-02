const statusEl = document.getElementById("status");
const createBtn = document.getElementById("createRequest");
const resultEl = document.getElementById("result");

function setStatus(text, className) {
  statusEl.textContent = text;
  statusEl.className = "status " + (className || "");
}

function setResult(text) {
  resultEl.textContent = text;
}

chrome.runtime.sendMessage({ type: "getToken" }, (res) => {
  if (res && !res.error) {
    setStatus("Already logged in.", "logged-in");
    createBtn.style.display = "block";
  } else {
    setStatus("Not logged in. Please log in via the popup.", "error");
  }
});

createBtn.addEventListener("click", async () => {
  createBtn.disabled = true;
  setResult("Creating request...");

  chrome.runtime.sendMessage(
    { type: "createRequest" },
    (res) => {
      createBtn.disabled = false;
      if (res?.error) {
        setResult("Error: " + res.error);
      } else {
        setResult("Success: " + JSON.stringify(res));
      }
    }
  );
});
