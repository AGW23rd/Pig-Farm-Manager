import { createContext, useContext } from 'react'
import type { Me } from './shared.ts'

/** On one phone alone, the person holding it may do everything. */
export type Access = { shared: boolean; director: boolean; me: Me | null }
export const AccessContext = createContext<Access>({ shared: false, director: true, me: null })
export const useAccess = () => useContext(AccessContext)
