import { onStop, onUserPrompt, type HookInput } from '../hook/index.js';
import type { Env, Write } from './shared.js';

/**
 * `askright hook <user-prompt|stop>`: called by the Claude Code plugin with the hook's JSON on stdin.
 * Always exits 0 and prints nothing except an optional JSON message, so a problem never blocks the prompt.
 */
export function cmdHook(args: string[], write: Write, env: Env, readStdin: () => string): number {
  let input: HookInput = {};
  try {
    const parsed: unknown = JSON.parse(readStdin());
    if (parsed && typeof parsed === 'object') input = parsed as HookInput;
  } catch {
    return 0;
  }
  const result = args[0] === 'user-prompt' ? onUserPrompt(input) : args[0] === 'stop' ? onStop(input, env) : { stdout: null };
  if (result.stdout) write(`${result.stdout}\n`);
  return 0;
}
