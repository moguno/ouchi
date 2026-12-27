import "./terminal.css";
import { TerminalDialog, lastTerminalUsername } from "./TerminalDialog";

/** IPAM unregistered-IP SSH entry: opens the built-in terminal
 * directly; the sandbox shell asks for the username on the
 * keyboard. The last username (remembered in localStorage by
 * the earlier small dialog) is passed as the prompt default —
 * Enter accepts it, typing another name overrides it for this
 * session only (the override is not re-remembered). */
export function IpamTerminalDialog({
  ip,
  onClose,
}: {
  ip: string;
  onClose: () => void;
}) {
  return (
    <TerminalDialog
      onClose={onClose}
      target={{
        host: ip,
        defaultUsername: lastTerminalUsername(),
      }}
    />
  );
}
