import 'server-only';

import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { appUsers, creditTransactions } from '@/db/schema';
import type { CloudHikeIdentity } from '@/lib/cloudhike-server';

const SIGNUP_CREDIT_BONUS = 100;

/**
 * Creates the local account mirror and signup-credit ledger entry atomically.
 * The unique user ID makes this idempotent: a retry or later sign-in cannot
 * award the signup bonus a second time.
 */
export async function registerCloudHikeUser(identity: CloudHikeIdentity) {
  return db.transaction(async (transaction) => {
    const [created] = await transaction
      .insert(appUsers)
      .values({ id: identity.id, name: identity.name, email: identity.email, credits: SIGNUP_CREDIT_BONUS })
      .onConflictDoNothing()
      .returning({ id: appUsers.id });

    if (created) {
      await transaction.insert(creditTransactions).values({
        userId: identity.id,
        amount: SIGNUP_CREDIT_BONUS,
        reason: 'signup_bonus',
      }).onConflictDoNothing();
    }

    const [account] = await transaction
      .select({ credits: appUsers.credits })
      .from(appUsers)
      .where(eq(appUsers.id, identity.id))
      .limit(1);

    if (!account) throw new Error('Unable to create the account record.');
    return account.credits;
  });
}

export async function getUserCredits(userId: string): Promise<number | null> {
  const [account] = await db
    .select({ credits: appUsers.credits })
    .from(appUsers)
    .where(eq(appUsers.id, userId))
    .limit(1);
  return account?.credits ?? null;
}

/** Ensure an existing CloudHike account has a local profile without granting a signup bonus. */
export async function ensureCloudHikeUser(identity: CloudHikeIdentity) {
  await db.insert(appUsers).values({
    id: identity.id,
    name: identity.name,
    email: identity.email,
    credits: 0,
  }).onConflictDoNothing();

  const [account] = await db
    .select({ id: appUsers.id, credits: appUsers.credits })
    .from(appUsers)
    .where(eq(appUsers.id, identity.id))
    .limit(1);

  if (!account) throw new Error('Unable to load the account record.');
  return account;
}
