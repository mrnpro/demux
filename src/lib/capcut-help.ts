/**
 * Where CapCut keeps its projects, and ready-made ways to open that folder.
 * One source for the page, the note inside each project and the helper file,
 * so all three always say the same thing.
 */

/** For Finder's Go > Go to Folder box. */
export const MAC_PROJECTS = '~/Movies/CapCut/User Data/Projects/com.lveditor.draft';

/** Windows fills in %LOCALAPPDATA% itself, so this works for any user name. */
export const WINDOWS_PROJECTS = '%LOCALAPPDATA%\\CapCut\\User Data\\Projects\\com.lveditor.draft';

/**
 * Opens that folder in File Explorer. Written to behave the same wherever it
 * is pasted: Command Prompt, PowerShell (which doesn't understand %NAME% on
 * its own) or the Run box (Windows key + R).
 */
export const WINDOWS_COMMAND = `cmd /c explorer "${WINDOWS_PROJECTS}"`;

/** A file that does the same with a double-click. It only opens a folder. */
export const WINDOWS_HELPER_NAME = 'Open CapCut projects folder.cmd';
export const WINDOWS_HELPER = [
	'@echo off',
	'rem Opens the folder where CapCut keeps its projects. Made by Demux.',
	`set "PROJECTS=${WINDOWS_PROJECTS}"`,
	'if exist "%PROJECTS%\\" (',
	'  start "" "%PROJECTS%"',
	') else (',
	"  echo CapCut's projects folder was not found here:",
	'  echo   %PROJECTS%',
	'  echo.',
	'  echo In CapCut, open Settings and look for "Save to". It shows the folder to use.',
	'  echo.',
	'  pause',
	')',
	''
].join('\r\n');
