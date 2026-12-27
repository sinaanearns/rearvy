import { notFound } from "next/navigation";
import { PrivacyPolicyDocument, policyMetadata } from "../document";
import { findPrivacyPolicy, PRIVACY_POLICIES } from "../policies";

type Props = { params: Promise<{ product: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return PRIVACY_POLICIES.filter(({ slug }) => slug !== "website")
    .map(({ slug }) => ({ product: slug }));
}

export async function generateMetadata({ params }: Props) {
  const policy = findPrivacyPolicy((await params).product);
  if (!policy || policy.slug === "website") notFound();
  return policyMetadata(policy);
}

export default async function ProductPrivacyPage({ params }: Props) {
  const policy = findPrivacyPolicy((await params).product);
  if (!policy || policy.slug === "website") notFound();
  return <PrivacyPolicyDocument policy={policy} />;
}
