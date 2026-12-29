# Added to the Windows installer by electron-builder.
# Adds the welcome, licence and uninstall confirmation pages, asks for an administrator only
# when it is needed, and gives the app its own Start menu folder with a shortcut to remove it.
# electron-builder's "menuCategory" can make the folder, but also doubles the install folder's name.

!define START_FOLDER "$SMPROGRAMS\${PRODUCT_NAME}"

# Packs the files one by one, so that the install page can list them. electron-builder's way is a
# single archive, which cannot.
!ifndef BUILD_UNINSTALLER
  # APP_ARM64 is set when the installer is for ARM computers.
  !ifdef APP_ARM64
    !define APP_BUILD_DIR "${PROJECT_DIR}\release\win-arm64-unpacked"
  !else
    !define APP_BUILD_DIR "${PROJECT_DIR}\release\win-unpacked"
  !endif
  SetCompressor lzma
!endif

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    ShowInstDetails show

    # Runs before anything is installed.
    Section "-permission"
      ${if} $permissionProblem != ""
        SetErrorLevel 1
        Abort "$permissionProblem"
      ${endIf}
    SectionEnd
  !endif
!macroend

!macro customWelcomePage
  Var chosenMode
  Var chosenFolder
  Var allUsersButton
  Var onlyMeButton
  Var choiceText
  Var permissionProblem

  # Ask before Cancel closes the installer.
  !define MUI_ABORTWARNING
  # Stay on the install page when it has finished, so that the list can be read.
  !define MUI_FINISHPAGE_NOAUTOCLOSE

  # Installing for everyone needs an administrator, which means starting the installer again.
  # electron-builder does that on the "who" page. Going back from the next page then closes it,
  # because the new copy has no earlier pages to show. These pages replace electron-builder's
  # own, and ask for permission only when Install is selected. The new copy then takes the
  # choices from the first one and starts installing.

  # The first copy has already shown the page.
  Function skipIfSeen
    ${if} ${isUpdated}
    ${orIf} ${UAC_IsInnerInstance}
      Abort
    ${endIf}
  FunctionEnd

  # The text below the choices, in electron-builder's words. This looks at the folders, because
  # skipping electron-builder's own page changes $hasPerUserInstallation and its partner.
  Function showChoiceText
    ${NSD_GetState} $allUsersButton $0
    ${if} $0 == ${BST_CHECKED}
      ${if} $perMachineInstallationFolder != ""
        StrCpy $0 "$(perMachineInstallExists)($perMachineInstallationFolder)$\r$\n$(reinstallUpgrade)"
      ${else}
        StrCpy $0 "$(freshInstallForAll)"
      ${endIf}
    ${else}
      ${if} $perUserInstallationFolder != ""
        StrCpy $0 "$(perUserInstallExists)($perUserInstallationFolder)$\r$\n$(reinstallUpgrade)"
      ${else}
        StrCpy $0 "$(freshInstallForCurrent)"
      ${endIf}
    ${endIf}
    ${NSD_SetText} $choiceText $0
  FunctionEnd

  Function choiceChanged
    Pop $0
    Call showChoiceText
  FunctionEnd

  Function whoPage
    Call skipIfSeen
    # Set on the command line. electron-builder's own page deals with these.
    ${if} ${isForAllUsers}
    ${orIf} ${isForCurrentUser}
      Abort
    ${endIf}
    ${if} $chosenMode == ""
      StrCpy $chosenMode $installMode
    ${endIf}

    !insertmacro MUI_HEADER_TEXT "$(chooseInstallationOptions)" "$(whoShouldThisApplicationBeInstalledFor)"
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0u 0u 300u 20u "$(selectUserMode)"
    Pop $0
    ${NSD_CreateRadioButton} 10u 30u 280u 20u "$(forAll)"
    Pop $allUsersButton
    System::Call "advapi32::GetUserName(t.r0,*i${NSIS_MAX_STRLEN})i"
    ${NSD_CreateRadioButton} 10u 50u 280u 20u "$(onlyForMe) ($0)"
    Pop $onlyMeButton
    ${if} $chosenMode == "all"
      ${NSD_Check} $allUsersButton
    ${else}
      ${NSD_Check} $onlyMeButton
    ${endIf}
    ${NSD_CreateLabel} 0u 110u 280u 50u ""
    Pop $choiceText
    Call showChoiceText
    ${NSD_OnClick} $allUsersButton choiceChanged
    ${NSD_OnClick} $onlyMeButton choiceChanged
    # Coming back from the next page leaves its shield on the button.
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${BCM_SETSHIELD} 0 0
    nsDialogs::Show
  FunctionEnd

  Function whoPageLeave
    ${NSD_GetState} $allUsersButton $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $chosenMode "all"
    ${else}
      StrCpy $chosenMode "CurrentUser"
    ${endIf}
  FunctionEnd

  Function wherePage
    ${if} ${isUpdated}
      Abort
    ${endIf}
    ${if} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_GetGlobalVar $chosenFolder
      ${if} $chosenFolder != ""
        StrCpy $INSTDIR $chosenFolder
        Abort
      ${endIf}
    ${endIf}
    ${if} $chosenMode == "all"
      !insertmacro setInstallModePerAllUsers
    ${elseIf} $chosenMode != ""
      !insertmacro setInstallModePerUser
    ${endIf}
  FunctionEnd

  Function wherePageShow
    # The Windows shield, on the button that asks for permission.
    GetDlgItem $0 $HWNDPARENT 1
    ${if} $chosenMode == "all"
    ${andIfNot} ${UAC_IsAdmin}
      SendMessage $0 ${BCM_SETSHIELD} 0 1
    ${else}
      SendMessage $0 ${BCM_SETSHIELD} 0 0
    ${endIf}
  FunctionEnd

  Function wherePageLeave
    ${if} $chosenMode != "all"
    ${orIf} ${UAC_IsAdmin}
      Return
    ${endIf}
    # Read from the page, because $INSTDIR may not have a folder that was typed in yet.
    FindWindow $0 "#32770" "" $HWNDPARENT
    GetDlgItem $0 $0 1019
    ${NSD_GetText} $0 $chosenFolder

    ShowWindow $HWNDPARENT ${SW_HIDE}
    !insertmacro UAC_RunElevated
    ${if} $0 == 0
    ${andIf} $1 = 1
    ${andIf} $2 != 0x666666
      # The new copy has done the work.
      Quit
    ${endIf}

    # 1223 means that the request was refused. The install page then shows this and stops.
    ${if} $0 == 1223
      StrCpy $permissionProblem "Installation failed: administrator permission was refused. Nothing was installed."
    ${elseIf} $0 == 0
      StrCpy $permissionProblem "Installation failed: that account is not an administrator. Nothing was installed."
    ${else}
      StrCpy $permissionProblem "Installation failed: Windows could not ask for administrator permission (error $0). Nothing was installed."
    ${endIf}
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${BCM_SETSHIELD} 0 0
    ShowWindow $HWNDPARENT ${SW_SHOW}
    BringToFront
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE skipIfSeen
  !insertmacro MUI_PAGE_WELCOME

  # Written by npm run notices.
  !define MUI_PAGE_CUSTOMFUNCTION_PRE skipIfSeen
  !insertmacro MUI_PAGE_LICENSE "${PROJECT_DIR}\scripts\installer-licence.txt"

  Page custom whoPage whoPageLeave

  # Leaves out electron-builder's "where" page. Defined again below, as other parts need it.
  !undef allowToChangeInstallationDirectory
!macroend

!macro customUnWelcomePage
  Var settingsBox
  Var deleteSettings

  !define MUI_UNABORTWARNING
  !insertmacro MUI_UNPAGE_WELCOME

  # On each click, so that going back keeps the choice.
  Function un.settingsBoxClicked
    Pop $0
    ${NSD_GetState} $settingsBox $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $deleteSettings "1"
    ${else}
      StrCpy $deleteSettings "0"
    ${endIf}
  FunctionEnd

  Function un.confirmPage
    # With two copies installed, electron-builder's page asks which one to remove instead.
    ${if} $hasPerUserInstallation == "1"
    ${andIf} $hasPerMachineInstallation == "1"
      Abort
    ${endIf}

    !insertmacro MUI_HEADER_TEXT "Uninstall ${PRODUCT_NAME}" "Remove ${PRODUCT_NAME} from your computer."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0u 0u 300u 20u "${PRODUCT_NAME} will be uninstalled from the following folder. Click Uninstall to start the uninstallation."
    Pop $0
    ${NSD_CreateLabel} 0u 32u 60u 10u "$(^UninstallingSubText)"
    Pop $0
    ${NSD_CreateText} 62u 30u 238u 12u "$INSTDIR"
    Pop $0
    SendMessage $0 ${EM_SETREADONLY} 1 0
    ${NSD_CreateCheckbox} 0u 62u 300u 12u "Also &delete my settings and app data"
    Pop $settingsBox
    ${if} $deleteSettings == "1"
      ${NSD_Check} $settingsBox
    ${endIf}
    ${NSD_OnClick} $settingsBox un.settingsBoxClicked
    ${NSD_CreateLabel} 12u 76u 288u 30u "This removes your saved servers, remembered user names, accepted certificates and preferences. It does not affect the portable version, or anything on your servers."
    Pop $0

    # Set here because electron-builder's page comes next, even though it is skipped.
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^UninstallBtn)"
    nsDialogs::Show
  FunctionEnd

  UninstPage custom un.confirmPage

  Function un.deleteSettings
    # The app keeps its data for each user, even when it is installed for everyone.
    SetShellVarContext current
    RMDir /r "$APPDATA\${PRODUCT_NAME}"
  FunctionEnd
!macroend

# electron-builder runs this at the start of its own "who" page. The question has been answered
# by then, so this makes it skip the page. The page after it sets the real choice.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${if} $chosenMode != ""
      StrCpy $isForceCurrentInstall "1"
    ${endIf}
  !endif
!macroend

!macro customPageAfterChangeDir
  !define allowToChangeInstallationDirectory
  !include StrContains.nsh

  !define MUI_PAGE_CUSTOMFUNCTION_PRE wherePage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW wherePageShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE wherePageLeave
  !insertmacro MUI_PAGE_DIRECTORY

  # Removing the app deletes its whole folder, so it must never be one that holds other things.
  Function useOwnFolder
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${if} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endIf}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_PRE useOwnFolder
!macroend

!macro customInstall
  CreateDirectory "${START_FOLDER}"
  CreateShortCut "${START_FOLDER}\${PRODUCT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
  WinShell::SetLnkAUMI "${START_FOLDER}\${PRODUCT_NAME}.lnk" "${APP_ID}"
  # The same option that Windows Settings uses, so that the right copy is removed.
  ${if} $installMode == "all"
    CreateShortCut "${START_FOLDER}\Uninstall ${PRODUCT_NAME}.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "/allusers"
  ${else}
    CreateShortCut "${START_FOLDER}\Uninstall ${PRODUCT_NAME}.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "/currentuser"
  ${endIf}
  ClearErrors
!macroend

!macro customUnInstall
  ${if} $deleteSettings == "1"
    ${if} ${UAC_IsInnerInstance}
      # Run by the copy that started this one. The administrator who gave permission may be
      # someone else, and their settings must stay.
      !insertmacro UAC_AsUser_Call Function un.deleteSettings ${UAC_SYNCREGISTERS}
    ${else}
      Call un.deleteSettings
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endIf}
    ${endIf}
  ${endIf}

  # The same rule that electron-builder uses for its own shortcuts.
  ${ifNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "${START_FOLDER}\${PRODUCT_NAME}.lnk"
    Delete "${START_FOLDER}\${PRODUCT_NAME}.lnk"
    Delete "${START_FOLDER}\Uninstall ${PRODUCT_NAME}.lnk"
    RMDir "${START_FOLDER}"
    ClearErrors
  ${endIf}
!macroend

# electron-builder runs this after removing an earlier copy, in place of the check below. It turns
# the messages of the install page back on, which electron-builder turns off just before. The
# check itself is the same as electron-builder's.
!macro customUnInstallCheck
  SetDetailsPrint both
  ${if} ${Errors}
    DetailPrint "Uninstall was not successful. Not able to launch uninstaller!"
  ${elseIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    SetErrorLevel 2
    Quit
  ${endIf}
!macroend
