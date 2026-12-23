import { useEffect, useState } from 'react'
import { isApple, isInstalled } from './shared.ts'
import { Form, Text } from './ui.tsx'

type InstallEvent = Event & { prompt: () => Promise<void> }
let waiting: InstallEvent | null = null
const heard = new Set<() => void>()
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  waiting = e as InstallEvent
  heard.forEach((f) => f())
})

export function InstallHelp() {
  const [, redraw] = useState(0),
    [done, setDone] = useState(isInstalled)
  useEffect(() => {
    const f = () => redraw((n) => n + 1),
      finish = () => setDone(true)
    heard.add(f)
    window.addEventListener('appinstalled', finish)
    return () => {
      heard.delete(f)
      window.removeEventListener('appinstalled', finish)
    }
  }, [])
  if (done) return null
  if (isApple())
    return (
      <div className="install">
        <h2>Put the app on your iPhone</h2>
        <ol>
          <li>Open this page in Safari.</li>
          <li>Tap the Share button (a square with an arrow pointing up). If you do not see it, tap ••• first.</li>
          <li>Scroll down, tap “Add to Home Screen”, then “Add”.</li>
          <li>Open the new icon and type your code there.</li>
        </ol>
      </div>
    )
  return (
    <div className="install">
      <h2>Put the app on your phone</h2>
      {waiting ? (
        <button
          className="main"
          onClick={() => {
            void waiting?.prompt()
            waiting = null
            redraw((n) => n + 1)
          }}
        >
          Install the app
        </button>
      ) : (
        <p>In Chrome, open the ⋮ menu and choose “Install app” or “Add to Home screen”.</p>
      )}
    </div>
  )
}

export function Join({ problem, join, example }: { problem: string; join: (code: string, name: string) => Promise<void>; example: () => void }) {
  const given = /#code=([\w-]+)/.exec(location.hash)?.[1] ?? '',
    // A code works once, and an iPhone keeps the browser and the installed app apart. Join in the app, not in Safari.
    [anyway, setAnyway] = useState(false),
    first = isApple() && !isInstalled() && !anyway,
    [setup, setSetup] = useState(false),
    [busy, setBusy] = useState(false),
    [wrong, setWrong] = useState(problem)
  return (
    <section className="welcome">
      <img className="logo" src="./logo.svg" alt="AMS AgriPro Farms" />
      <h1>AMS AgriPro farm app</h1>
      <p>The farm’s records, jobs and reports, shared by the directors, the farm manager and the farm assistants.</p>
      <InstallHelp />
      {first ? (
        <>
          {given && (
            <p>
              Your code: <b className="code">{given}</b>
            </p>
          )}
          <button className="link" onClick={() => setAnyway(true)}>
            Use it in the browser instead
          </button>
        </>
      ) : (
        <div className="join">
          <h2>{setup ? 'Set up the farm' : 'Enter your code'}</h2>
          {wrong && (
            <p className="problem" role="alert">
              {wrong}
            </p>
          )}
          <Form
            key={String(setup)}
            save={busy ? 'One moment…' : 'Join the farm'}
            onSave={(v) => {
              if (busy) return
              setBusy(true)
              setWrong('')
              join(v.code, v.name ?? '')
                .then(() => history.replaceState(null, '', location.pathname))
                .catch((e: Error) => {
                  setWrong(e.name === 'TypeError' || e.name === 'TimeoutError' ? 'No signal. Joining needs the internet.' : e.message)
                  setBusy(false)
                })
            }}
          >
            <Text label={setup ? 'Setup code' : 'Code from a director'} name="code" value={setup ? '' : given} required wide />
            {setup && <Text label="Your name" name="name" required wide />}
          </Form>
          <div className="row">
            <button className="link" onClick={() => setSetup(!setup)}>
              {setup ? 'I have a code from a director' : 'I am setting up the farm for the first time'}
            </button>
          </div>
        </div>
      )}
      <button className="link" onClick={example}>
        Look around an example farm
      </button>
    </section>
  )
}
