; A second Start menu (and desktop) entry that opens the compact scratchpad window.
!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME} Scratchpad.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--scratchpad"
    ${If} $UpdateMode <> 1
      CreateShortcut "$DESKTOP\${PRODUCTNAME} Scratchpad.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--scratchpad"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\${PRODUCTNAME} Scratchpad.lnk"
    Delete "$DESKTOP\${PRODUCTNAME} Scratchpad.lnk"
  ${EndIf}
!macroend
