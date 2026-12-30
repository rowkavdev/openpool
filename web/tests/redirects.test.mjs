import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readConfig, safeReturn} from '../lib/config.ts'
const site='https://example.org'
const vars={AUTH_URL:site,AUTH_SECRET:'example'.repeat(6),AUTH_GITHUB_ID:'sample',AUTH_GITHUB_SECRET:'sample'}
test('Optional sign-in needs all server settings',()=>{
 for(const key of Object.keys(vars)) assert.equal(readConfig({...vars,[key]:''}),null)
 assert.equal(readConfig(vars).origin,site)
 assert.equal(readConfig({...vars,AUTH_URL:'http://127.0.0.1:48760/'}).origin,'http://127.0.0.1:48760')
 assert.equal(readConfig({...vars,AUTH_URL:'http://example.org'}),null)
 assert.equal(readConfig({...vars,AUTH_URL:'https://example.org/home'}),null)
})
test('Return to a known same-site page without carrying query or fragment data',()=>{
 for (const url of ['/account',site+'/account?foo=bar#extra'])assert.equal(safeReturn(url,site),site+'/account')
 for (const url of ['https://other.example.org/account','//other.example.org/','/api/auth/signout','/missing'])assert.equal(safeReturn(url,site),site+'/')
})
