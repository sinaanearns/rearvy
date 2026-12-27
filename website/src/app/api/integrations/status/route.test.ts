import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { GET } from "./route";

test("integration status counts synced documents without downloading them", async (t) => {
  const aggregateCollections: string[] = [];
  const detailCollections: string[] = [];
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "owner" }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", ((name: string) => ({
    where: (field: string, op: string, userId: string) => {
      assert.equal(field, "user_id");
      assert.equal(op, "==");
      assert.equal(userId, "owner");
      return {
        get: async () => {
          detailCollections.push(name);
          const row = { user_id: userId };
          return {
            docs: [{
              id: `${name}-1`,
              data: () => row,
            }],
          };
        },
        count: () => ({
          get: async () => {
            aggregateCollections.push(name);
            return { data: () => ({ count: 7 }) };
          },
        }),
      };
    },
  })) as unknown as typeof adminDb.collection);

  const response = await GET(new NextRequest("http://localhost/api/integrations/status", {
    headers: { Authorization: "Bearer token" },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(aggregateCollections.sort(), [
    COLLECTIONS.PRODUCTS,
    COLLECTIONS.ORDERS,
    COLLECTIONS.YOUTUBE_VIDEOS,
    COLLECTIONS.YOUTUBE_COMMENTS,
    COLLECTIONS.INSTAGRAM_POSTS,
    COLLECTIONS.INSTAGRAM_COMMENTS,
    COLLECTIONS.WEBSITE_PAGEVIEWS,
    COLLECTIONS.WEBSITE_SESSIONS,
    COLLECTIONS.FACEBOOK_POSTS,
    COLLECTIONS.FACEBOOK_COMMENTS,
    COLLECTIONS.GITHUB_REPOS,
    COLLECTIONS.GITHUB_ISSUES,
    COLLECTIONS.GITHUB_PULL_REQUESTS,
    COLLECTIONS.RAZORPAY_PAYMENTS,
    COLLECTIONS.GMAIL_MESSAGES,
    COLLECTIONS.EXCEL_WORKBOOKS,
    COLLECTIONS.EXCEL_ROWS,
  ].sort());
  assert.deepEqual(detailCollections.sort(), [COLLECTIONS.INTEGRATIONS, COLLECTIONS.WEBSITES].sort());
  assert.deepEqual(body.syncedData, {
    products: 7,
    orders: 7,
    videos: 7,
    youtubeComments: 7,
    instagramPosts: 7,
    instagramComments: 7,
    websitePageviews: 7,
    websiteSessions: 7,
    facebookPosts: 7,
    facebookComments: 7,
    githubRepos: 7,
    githubIssues: 7,
    githubPullRequests: 7,
    razorpayPayments: 7,
    gmailMessages: 7,
    excelWorkbooks: 7,
    excelRows: 7,
  });
  assert.equal(body.integrations[0].id, `${COLLECTIONS.INTEGRATIONS}-1`);
  assert.equal(body.websites[0].id, `${COLLECTIONS.WEBSITES}-1`);
});
