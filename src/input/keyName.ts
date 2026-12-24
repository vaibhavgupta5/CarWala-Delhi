/** Friendly key names (KeyE → E, ArrowLeft → L) for menus and HUD hints. */
export function keyName(code: string) {
  const named: Record<string, string> = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
    AltLeft: 'L Alt', AltRight: 'R Alt', Backquote: '`', Escape: 'Esc', Space: 'Space',
    Enter: 'Enter', NumpadEnter: 'Num Enter', Backspace: 'Backspace',
  };
  return named[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}
