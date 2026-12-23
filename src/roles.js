function roleFor(store, admins) {
  const id = store.discord?.user?.id;
  if (typeof id === 'string' && /^\d{17,20}$/.test(id) && admins.includes(id)
      && store.discord.access && store.google?.access && store.google.user?.id) return 'admin';
  return store.support?.donor || Number(store.support?.total) >= 5 ? 'donor' : 'user';
}

module.exports = { roleFor };
