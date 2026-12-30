; A second Start menu (and desktop) entry that opens the compact scratchpad window.
; Shortcuts from earlier builds were named without the parentheses; they are replaced.
!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
    Delete "$SMPROGRAMS\${PRODUCTNAME} Scratchpad.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME} (Scratchpad).lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--scratchpad"
    ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME} Scratchpad.lnk"
      Delete "$DESKTOP\${PRODUCTNAME} Scratchpad.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME} (Scratchpad).lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--scratchpad"
    ${ElseIf} $UpdateMode <> 1
      CreateShortcut "$DESKTOP\${PRODUCTNAME} (Scratchpad).lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--scratchpad"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\${PRODUCTNAME} (Scratchpad).lnk"
    Delete "$DESKTOP\${PRODUCTNAME} (Scratchpad).lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME} Scratchpad.lnk"
    Delete "$DESKTOP\${PRODUCTNAME} Scratchpad.lnk"
  ${EndIf}
!macroend
