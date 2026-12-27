export const CLOUDHIKE_SERVICES = ['postgres', 'auth', 'storage', 'redis', 'jobs', 'email'] as const;
export type CloudHikeService = typeof CLOUDHIKE_SERVICES[number];
