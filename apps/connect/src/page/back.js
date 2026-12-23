// The browser is done: goes back to the app that asked, once, as soon as this
// is loaded. The button it presses stays for a browser that would not.

const back = document.getElementById("back");
if (back instanceof HTMLFormElement) back.submit();
else location.assign(back.href);
