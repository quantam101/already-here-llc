"""Run exact candidate Lua text with system Lua and a small in-memory Redis command shim.

Supplemental script/logic smoke only, not a substitute for a real Redis server or
the hosted provider. Use tests/canonical-guarded-redis.test.mjs for that gate.
"""
import ctypes
import ctypes.util
from pathlib import Path
import re

name=ctypes.util.find_library('lua5.4') or ctypes.util.find_library('lua5.3')
if not name:
    print('SKIP: system Lua library unavailable; supplemental script smoke not run.')
    raise SystemExit(0)
lib=ctypes.CDLL(name)
lib.luaL_newstate.restype=ctypes.c_void_p
lib.luaL_openlibs.argtypes=[ctypes.c_void_p]
lib.luaL_loadstring.argtypes=[ctypes.c_void_p,ctypes.c_char_p];lib.luaL_loadstring.restype=ctypes.c_int
lib.lua_pcallk.argtypes=[ctypes.c_void_p,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_longlong,ctypes.c_void_p];lib.lua_pcallk.restype=ctypes.c_int
lib.lua_tolstring.argtypes=[ctypes.c_void_p,ctypes.c_int,ctypes.c_void_p];lib.lua_tolstring.restype=ctypes.c_char_p
lib.lua_close.argtypes=[ctypes.c_void_p]
source=Path('lib/canonical-store.ts').read_text()
claim,guard=re.findall(r'const script\s*=\s*`(.*?)`;',source,re.S)[-2:]
preamble=r'''
local data,kinds={},{}
local function hash(k) if not data[k] then data[k]={};kinds[k]='hash' end; return data[k] end
local redis={}
function redis.call(cmd,key,...)
  local a={...};local old=data[key] or {}
  if cmd=='HGET' then return old[a[1]] or false end
  if cmd=='HSET' then for i=1,#a,2 do hash(key)[a[i]]=tostring(a[i+1]) end;return 1 end
  if cmd=='HSETNX' then if old[a[1]]~=nil then return 0 end; hash(key)[a[1]]=tostring(a[2]);return 1 end
  if cmd=='HEXISTS' then return old[a[1]]~=nil and 1 or 0 end
  if cmd=='TYPE' then return {ok=kinds[key] or 'none'} end
  if cmd=='EXISTS' then return data[key] and 1 or 0 end
  if cmd=='ZADD' then if not data[key] then data[key]={};kinds[key]='zset' end;return 1 end
  error('unexpected command '..cmd)
end
local payload
local cjson={decode=function(_value) return payload end}
'''
claim_wrap='local function claim(KEYS,ARGV)\n'+claim+'\nend\n'
guard_wrap='local function guard(KEYS,ARGV)\n'+guard+'\nend\n'
cases=r'''
local first='"2026-12-30T10:00:00.000Z"'
local later='"2026-12-31T10:00:00.000Z"'
local claimKeys={'claim','table:claims','all'}
local function args(time,submitted)
 return {time,300000,'"id"','"generic_intake_submission"',first,'"test"','id','generic_intake_submission','"fp"',submitted}
end
assert(claim(claimKeys,args(1000000,first))=='claimed')
assert(data.claim.submitted_at==first)
data.claim.claimed_at_ms='0'
assert(claim(claimKeys,args(2000000,later))=='claimed')
assert(data.claim.submitted_at==first and data.claim.attempts=='2')
local different=args(3000000,later);different[9]='"different"'
assert(claim(claimKeys,different)=='in_progress')
data.claim.submitted_at=nil
data.claim.claimed_at_ms='0'
assert(claim(claimKeys,args(3000000,later))=='in_progress' and data.claim.submitted_at==nil)
hash('job').status='"pending"'
hash('dispatch').status='"queued"'
payload={checks={{key=1,exists=true,fields={status='"pending"'},absent={}},{key=2,exists=true,fields={status='"queued"'},absent={'booking_id'}}},
patches={{key=1,fields={status='"booked"'},defaults={},score=1,tableKey=3,allKey=5,member='job',allMember='jobs:job'},{key=2,fields={status='"booked"',booking_id='"test"'},defaults={},score=1,tableKey=4,allKey=5,member='dispatch',allMember='dispatches:dispatch'}}}
local keys={'job','dispatch','table:jobs','table:dispatches','all'}
data.dispatch.status='"dispatched"'
assert(guard(keys,{'fixture'})==0 and data.job.status=='"pending"' and data.dispatch.status=='"dispatched"')
data.dispatch.status='"queued"'
kinds['table:dispatches']='string';data['table:dispatches']={}
assert(guard(keys,{'fixture'})==-1 and data.job.status=='"pending"')
kinds['table:dispatches']=nil;data['table:dispatches']=nil
assert(guard(keys,{'fixture'})==1 and data.job.status=='"booked"' and data.dispatch.status=='"booked"')
assert(data.dispatch.booking_id=='"test"')
'''
state=lib.luaL_newstate()
try:
    lib.luaL_openlibs(state)
    code=(preamble+claim_wrap+guard_wrap+cases).encode()
    if lib.luaL_loadstring(state,code) or lib.lua_pcallk(state,0,0,0,0,None):
        raise AssertionError(lib.lua_tolstring(state,-1,None).decode())
finally:
    lib.lua_close(state)
print('PASS: actual Lua interpreter (Redis command shim): HSETNX first timestamp, lease reclaim, stale-batch no-write, wrong-type preflight, successful batch; real Redis still required.')
