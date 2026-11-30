!macro customUnInstall
  ${IfNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除指纹浏览器的本地环境数据？$\r$\n$\r$\n选择“否”会保留各环境的登录状态、Cookie、缓存和配置，重新安装后可恢复。" /SD IDNO IDYES listpilot_delete_browser_data IDNO listpilot_keep_browser_data
    listpilot_delete_browser_data:
      RMDir /r "$APPDATA\ListPilot AI\browser-environments"
      Goto listpilot_browser_data_done
    listpilot_keep_browser_data:
    listpilot_browser_data_done:
  ${EndIf}
!macroend
