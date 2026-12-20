"use strict";
/**
 * N1 (28 Nov): which notification rows a user may read or mark read.
 * A null user_id is a broadcast to staff; a borrower reads only rows addressed
 * to them. The id is checked so it cannot change the filter expression.
 */
function readScope(user) {
  const id = user?.id;
  if (id === undefined || id === null || !/^[\w-]+$/.test(String(id))) throw new Error("No user");
  return user.role === "msme_borrower" ? `user_id.eq.${id}` : `user_id.is.null,user_id.eq.${id}`;
}
module.exports = { readScope };
