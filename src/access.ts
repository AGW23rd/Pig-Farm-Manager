import { createContext, useContext } from 'react'
import type { Me } from './shared.ts'

/** On one phone alone, the person holding it may do everything. */
/** `leads` is a director or the farm manager: everything except money, staff and settings. */
export type Access = { shared: boolean; director: boolean; leads: boolean; me: Me | null }
export const AccessContext = createContext<Access>({ shared: false, director: true, leads: true, me: null })
export const useAccess = () => useContext(AccessContext)
