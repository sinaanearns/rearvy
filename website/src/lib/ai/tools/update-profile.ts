import { tool } from 'ai';
import { z } from 'zod';
import type { ToolContext } from '../types';
import { COLLECTIONS } from '@/lib/firebase/schema';
import { createServerLogger } from '@/lib/server-logger';
import { normalizeProfileAvatarUrl, normalizeProfileProjectLinks, normalizeProfileUsername } from '@/lib/profile/profile-normalization';

const log = createServerLogger('UpdateProfileTool');

export function updateProfile(ctx: ToolContext) {
  return tool({
    description: "Apply personal or business profile changes stated by the signed-in user. NOT for describing, setting up or running a whole business (call planBusinessSetup for that, then setCompanyFact for the answers). Send only the fields they volunteered or asked to change; do not interview them or guess missing details. Supports name, username, photo, bio, skills, business name/type, timezone and currency.",
    inputSchema: z.object({
      full_name: z.string().optional(),
      username: z.string().trim().max(30).optional().describe("The user's requested messaging handle; not their email or account ID"),
      business_name: z.string().optional(),
      business_type: z.enum(['shopify', 'content_creator', 'agency', 'other']).nullable().optional(),
      bio: z.string().optional(),
      working_on: z.string().optional(),
      skills: z.array(z.string()).nullable().optional(),
      project_links: z.array(z.string()).nullable().optional(),
      avatar_url: z.string().optional(),
      timezone: z.string().optional(),
      currency: z.string().optional(),
      metamask_address: z.string().optional(),
      metamask_chain_id: z.string().optional(),
      metamask_network: z.string().optional(),
    }),
    execute: async (input) => {
      try {
        const userId = ctx.userId;
        if (!userId) {
          throw new Error('User ID is required');
        }
        if (!input || typeof input !== "object") {
          log.warn("updateProfile called without a valid input payload");
          return { success: false };
        }

        const profileRef = ctx.adminDb.collection(COLLECTIONS.PROFILES).doc(userId);

        const updateData: Record<string, unknown> = {
          updated_at: new Date(),
        };

        if (input.username !== undefined) {
          const username = normalizeProfileUsername(input.username);
          if (input.username.trim() && !username) return { success: false, error: "Username must contain letters, numbers or underscores." };
          if (username) {
            const existing = await ctx.adminDb.collection(COLLECTIONS.PROFILES)
              .where("username_lower", "==", username).limit(1).get();
            if (!existing.empty && existing.docs[0].id !== userId) return { success: false, error: "Username is already taken." };
          }
          updateData.username = username || null;
          updateData.username_lower = username || null;
        }

        if (input.full_name !== undefined) {
          updateData.full_name = input.full_name ?? null;
        }
        if (input.business_name !== undefined) {
          updateData.business_name = input.business_name ?? null;
        }
        if (input.business_type !== undefined) {
          updateData.business_type = input.business_type ?? null;
        }
        if (input.bio !== undefined) {
          updateData.bio = input.bio ?? null;
        }
        if (input.working_on !== undefined) {
          updateData.working_on = input.working_on ?? null;
        }
        if (input.skills !== undefined) {
          updateData.skills = input.skills ?? null;
        }
        if (input.project_links !== undefined) {
          updateData.project_links = normalizeProfileProjectLinks(input.project_links);
        }
        if (input.avatar_url !== undefined) {
          const avatar = input.avatar_url ? normalizeProfileAvatarUrl(input.avatar_url) : null;
          if (input.avatar_url && !avatar) return { success: false, error: "Profile photo URL is invalid." };
          updateData.avatar_url = avatar;
        }
        if (input.timezone !== undefined) {
          updateData.timezone = input.timezone ?? null;
        }
        if (input.currency !== undefined) {
          updateData.currency = input.currency ?? null;
        }
        if (input.metamask_address !== undefined) {
          updateData.metamask_address = input.metamask_address ?? null;
        }
        if (input.metamask_chain_id !== undefined) {
          updateData.metamask_chain_id = input.metamask_chain_id ?? null;
        }
        if (input.metamask_network !== undefined) {
          updateData.metamask_network = input.metamask_network ?? null;
        }

        const hasChanges = Object.keys(updateData).length > 1;
        if (hasChanges) {
          await profileRef.set(updateData, { merge: true });
        }

        return { success: true };
      } catch (error) {
        log.error('Failed to update profile:', error);
        return { success: false };
      }
    },
  });
}

