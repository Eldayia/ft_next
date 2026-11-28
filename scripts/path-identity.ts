import {realpathSync} from 'node:fs';

/**
 * Compare existing paths by their resolved filesystem identity. A false result
 * is returned for missing/unresolvable paths, so aliases never prove ownership
 * unless both names currently reach an existing location.
 */
export function sameInstallationPath(first:string,second:string):boolean{
  try{
    return realpathSync(first)===realpathSync(second);
  }catch{
    return false;
  }
}
