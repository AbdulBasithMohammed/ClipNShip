; Extra installer steps, picked up by electron-builder from build/installer.nsh.
;
; Registers ClipNShip for video files WITHOUT changing the default player:
;  - "Open with > ClipNShip" (OpenWithProgids + Applications\ClipNShip.exe)
;  - a right-click "Edit in ClipNShip" entry (SystemFileAssociations verb; on Windows 11 it's under "Show more options")
; Both launch ClipNShip.exe "<file>", which starts a new clip from that video.
; SHCTX is HKCU for a per-user install and HKLM for an all-users one.

!define CNS_PROGID "ClipNShip.Video"
!define CNS_EXE "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

!macro cnsRegisterExt EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${CNS_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".${EXT}" ""
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\ClipNShip" "" "Edit in ClipNShip"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\ClipNShip" "Icon" '"${CNS_EXE}",0'
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\ClipNShip\command" "" '"${CNS_EXE}" "%1"'
!macroend

!macro cnsUnregisterExt EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${CNS_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\.${EXT}\shell\ClipNShip"
!macroend

!macro cnsForEachExt MACRO
  !insertmacro ${MACRO} mp4
  !insertmacro ${MACRO} mov
  !insertmacro ${MACRO} m4v
  !insertmacro ${MACRO} mkv
  !insertmacro ${MACRO} webm
  !insertmacro ${MACRO} avi
  !insertmacro ${MACRO} wmv
  !insertmacro ${MACRO} flv
  !insertmacro ${MACRO} ts
  !insertmacro ${MACRO} mts
  !insertmacro ${MACRO} m2ts
  !insertmacro ${MACRO} mpg
  !insertmacro ${MACRO} mpeg
  !insertmacro ${MACRO} 3gp
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\${CNS_PROGID}" "" "Video"
  WriteRegStr SHCTX "Software\Classes\${CNS_PROGID}\DefaultIcon" "" '"${CNS_EXE}",0'
  WriteRegStr SHCTX "Software\Classes\${CNS_PROGID}\shell\open" "FriendlyAppName" "ClipNShip"
  WriteRegStr SHCTX "Software\Classes\${CNS_PROGID}\shell\open\command" "" '"${CNS_EXE}" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "ClipNShip"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\DefaultIcon" "" '"${CNS_EXE}",0'
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"${CNS_EXE}" "%1"'
  !insertmacro cnsForEachExt cnsRegisterExt
  ; Tell Explorer the associations changed so the menus update without a sign-out.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  !insertmacro cnsForEachExt cnsUnregisterExt
  DeleteRegKey SHCTX "Software\Classes\${CNS_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
