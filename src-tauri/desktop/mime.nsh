!define WBS_MIME "application/vnd.openstruct.whiteboard"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\.wbs" "Content Type" "${WBS_MIME}"
  WriteRegStr SHCTX "Software\Classes\MIME\Database\Content Type\${WBS_MIME}" "Extension" ".wbs"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $R0 SHCTX "Software\Classes\.wbs" "Content Type"
  ${If} $R0 == "${WBS_MIME}"
    DeleteRegValue SHCTX "Software\Classes\.wbs" "Content Type"
  ${EndIf}
  ReadRegStr $R0 SHCTX "Software\Classes\MIME\Database\Content Type\${WBS_MIME}" "Extension"
  ${If} $R0 == ".wbs"
    DeleteRegValue SHCTX "Software\Classes\MIME\Database\Content Type\${WBS_MIME}" "Extension"
    DeleteRegKey /ifempty SHCTX "Software\Classes\MIME\Database\Content Type\${WBS_MIME}"
  ${EndIf}
!macroend
