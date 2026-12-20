import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commandShell, loginShell } from '../src/main/os'
import { execFileSync } from '../src/main/process'

const POSIX = process.platform !== 'win32'
/** The PATH the login shell gave Gui: a version manager's Node.js first, as in Terminal. */
const LOGIN = '/Users/me/.nvm/versions/node/v22.12.0/bin:/opt/homebrew/bin:/usr/bin:/bin'
const GUI_NODE = '/gui/runtimes/node/bin'

describe.skipIf(!POSIX)("a project's command, in the login shell", () => {
  test("a shell that reads sh's syntax gets the login shell's PATH back, after Gui's Node.js", () => {
    const shells = ['/bin/zsh', '/opt/homebrew/bin/bash', '/bin/sh', '/usr/bin/dash', '/bin/ksh93']
    for (const SHELL of [...shells, '/usr/local/bin/zsh-5.9', '/bin/bash5.2']) {
      const launch = loginShell({ SHELL }, 'npm run dev', {
        dir: GUI_NODE,
        path: `${LOGIN}:${GUI_NODE}`,
      })
      expect(launch.file).toBe(SHELL)
      expect(launch.args[0]).toBe('-lc')
      expect(launch.args[1]).toEndWith('; npm run dev')
      // Through the env, each folder once: the command's text stays as the user wrote it.
      expect(launch.env).toEqual({ GUI_PATH_FIRST: `${GUI_NODE}:${LOGIN}` })
    }
    expect(loginShell({ SHELL: '/bin/zsh' }, 'npm i', { path: LOGIN }).env).toEqual({
      GUI_PATH_FIRST: LOGIN,
    })
    // No SHELL: the default one, which reads sh.
    expect(loginShell({}, 'npm i', { path: LOGIN }).env).toEqual({ GUI_PATH_FIRST: LOGIN })
  })

  test('nothing to put back: the command as written, and no leftover GUI_PATH_FIRST', () => {
    for (const SHELL of ['/bin/zsh', '/usr/bin/fish', '/usr/bin/nu']) {
      expect(loginShell({ SHELL }, 'npm run dev')).toEqual({
        file: SHELL,
        args: ['-lc', 'npm run dev'],
        env: { GUI_PATH_FIRST: undefined },
      })
    }
  })

  test("fish gets only Gui's Node.js back, with the line it has always had", () => {
    const fish = loginShell({ SHELL: '/opt/homebrew/bin/fish' }, 'npm run dev', {
      dir: GUI_NODE,
      path: LOGIN,
    })
    expect(fish.args).toEqual(['-lc', 'export PATH="$GUI_PATH_FIRST:$PATH"; npm run dev'])
    expect(fish.env).toEqual({ GUI_PATH_FIRST: GUI_NODE })
    expect(loginShell({ SHELL: '/usr/bin/fish' }, 'npm i', { path: LOGIN }).args).toEqual([
      '-lc',
      'npm i',
    ])
  })

  test("a shell that can't read sh gets no line: Gui's Node.js goes first on the PATH it's given", () => {
    for (const SHELL of ['/opt/homebrew/bin/nu', '/bin/tcsh', '/usr/bin/xonsh']) {
      const env = { SHELL, PATH: `${LOGIN}:${GUI_NODE}` }
      const launch = loginShell(env, 'npm run dev', { dir: GUI_NODE, path: LOGIN })
      expect(launch.args).toEqual(['-lc', 'npm run dev'])
      expect(launch.env).toEqual({ GUI_PATH_FIRST: undefined, PATH: `${GUI_NODE}:${LOGIN}` })
    }
  })

  test('commandShell is the login shell, off Windows', () => {
    const env = { SHELL: '/bin/bash' }
    const first = { dir: GUI_NODE, path: LOGIN }
    expect(commandShell(env, 'npm run dev', first)).toEqual(loginShell(env, 'npm run dev', first))
  })
})

describe.skipIf(POSIX)("a project's command on Windows", () => {
  test("cmd.exe, as before: Gui's Node.js first on its PATH, no profile to undo", () => {
    const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe', PATH: 'C:\\Windows' }
    expect(commandShell(env, 'npm run dev', { dir: 'C:\\gui\\node', path: 'C:\\x' })).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: '/d /s /c "npm run dev"',
      env: { PATH: 'C:\\gui\\node;C:\\Windows' },
    })
    expect(commandShell(env, 'npm run dev', { path: 'C:\\x' }).env).toEqual({})
  })
})

/** This computer's shells that read sh's syntax, by full path. */
const SHELLS = ['zsh', 'bash', 'sh', 'dash', 'ksh'].flatMap((name) => {
  const file = ['/bin', '/usr/bin'].map((dir) => join(dir, name)).find((path) => existsSync(path))
  return file ? [file] : []
})

// Real login shells, reading a stand-in profile in a home of their own (never this Mac's).
describe.skipIf(!POSIX)('a login profile that sets PATH again', () => {
  test.each(SHELLS)(
    "%s: the login shell's PATH comes first, then what the profile added, each once",
    async (shell) => {
      const home = await mkdtemp(join(tmpdir(), 'gui-login-profile-'))
      try {
        // As Debian's /etc/profile does: PATH set outright, with a folder of the profile's own
        // and one that Gui's PATH also has.
        const profile = 'PATH=/usr/bin:/bin:/profile/bin:/gui/tools/bin; export PATH\n'
        await writeFile(join(home, '.profile'), profile)
        await writeFile(join(home, '.zprofile'), profile)
        // Gui's PATH, as the login shell gave it: system folders last, as in Terminal.
        const path = '/gui/tools/bin:/gui/nvm/bin:/usr/bin:/bin'
        const run = (dir: string | null, restore: boolean) => {
          const launch = loginShell({ SHELL: shell }, 'printf %s "$PATH"', {
            dir,
            path: restore ? path : null,
          })
          const env = { HOME: home, ZDOTDIR: home, PATH: path, ...launch.env }
          return String(execFileSync(launch.file, launch.args, { env })).split(':')
        }

        // Until now: whatever the profile made of it.
        const profiles = run(null, false)
        expect(profiles).toContain('/profile/bin')
        expect(profiles.slice(0, 2)).not.toEqual(['/gui/tools/bin', '/gui/nvm/bin'])

        const once = (dirs: string[]) => [...new Set(dirs)]
        const restored = run(null, true)
        expect(restored).toEqual(once([...path.split(':'), ...profiles]))
        expect(restored.slice(0, 4)).toEqual(path.split(':'))
        expect(restored).toContain('/profile/bin')

        const onGuiNode = run(GUI_NODE, true)
        expect(onGuiNode).toEqual([GUI_NODE, ...restored])
        expect(new Set(onGuiNode).size).toBe(onGuiNode.length)
      } finally {
        await rm(home, { recursive: true, force: true })
      }
    },
  )
})
