# What Gui adds to electron-builder's Windows installer, which includes this file by itself.

!macro customInit
  # Quitting Gui with an update waiting starts its installer with `--updated /S` (electron-updater's
  # addQuitHandler). It removes the old version before it unpacks the new one, so it shows its
  # window after all: whoever opens Gui meanwhile sees why it isn't there. A plain /S (winget,
  # scripts) stays silent.
  ${if} ${isUpdated}
    SetSilent normal
  ${endIf}
!macroend

!macro customInstall
  # An installer that shows its window starts Gui at its end, but whoever just quit Gui doesn't
  # want it back. Restart to Update passes --force-run.
  ${if} ${isUpdated}
  ${andIfNot} ${isForceRun}
    !insertmacro quitSuccess
  ${endIf}
!macroend
