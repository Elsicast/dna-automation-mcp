import {readFileSync} from 'node:fs'

// The relay and the planner must use exactly the same slot order as the game.
const source=readFileSync(new URL('../game/game.js',import.meta.url),'utf8')
export const {optionsFor,roleParts,weaponParts,roleBatch}=Function(source+'\nreturn {optionsFor,roleParts,weaponParts,roleBatch}')()
