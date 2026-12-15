// Copy buttons (see src/components/CopyButton.astro): <button command="--copy" commandfor="id">, with the next sibling a role="status" bubble.
// Follows Modern Web Guidance's copy-button guide: Invoker Commands, with a click fallback where they are missing.

const timers = new WeakMap();
let lastMessage = '';

function report(button, ok) {
  const tip = button.nextElementSibling;
  if (!tip) return;
  clearTimeout(timers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let message = ok ? 'Copied' : 'Copy failed';
  // VoiceOver skips a message identical to the last one; a no-break space makes it differ.
  if (message === lastMessage) message += ' ';
  lastMessage = message;
  tip.textContent = '';
  void button.offsetWidth; // restart the CSS animation
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => (tip.textContent = message));
  timers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      tip.textContent = '';
    }, 2000),
  );
}

async function copy(button, target) {
  const text = target.innerText.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    report(button, true);
  } catch {
    report(button, false);
  }
}

if ('CommandEvent' in window) {
  // `command` events do not bubble: listen in the capture phase.
  document.addEventListener(
    'command',
    (event) => {
      if (event.command === '--copy') void copy(event.source, event.target);
    },
    true,
  );
} else {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button[command="--copy"]');
    if (!button) return;
    const target = document.getElementById(button.getAttribute('commandfor') ?? '');
    if (target) void copy(button, target);
  });
}
