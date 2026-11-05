/**
 * Read-only candidate-profile tool.
 *
 * The response is summary-first. Contact details are only included when the
 * caller explicitly requests the `contact` section, and CV file contents,
 * storage paths and document download URLs are never part of the allowlist.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { truncate } from '../format.js';
import type { ServerDependencies } from '../server.js';
import { LIMITS, limitCollection } from './map.js';
import { READ_ONLY_ANNOTATIONS, runRead } from './runner.js';
import { candidateProfileSchema } from './schemas.js';

export const PROFILE_SECTIONS = [
  'contact',
  'skills',
  'education',
  'experience',
  'projects',
  'certifications',
  'languages',
  'preferences',
] as const;

type ProfileSection = (typeof PROFILE_SECTIONS)[number];

export const getCandidateProfileInput = z.strictObject({
  include: z.array(z.enum(PROFILE_SECTIONS)).max(PROFILE_SECTIONS.length).default([]),
});

const MAX_EDUCATION = 20;
const MAX_EXPERIENCES = 20;
const MAX_PROJECTS = 20;
const MAX_CERTIFICATIONS = 20;
const MAX_LANGUAGES = 20;
const MAX_TARGET_ROLES = 20;
const MAX_LOCATION_TIERS = 20;

function sectionInfo(collection: { total: number; returned: number; truncated: boolean }) {
  return {
    total: collection.total,
    returned: collection.returned,
    truncated: collection.truncated,
  };
}

export function registerProfileTools(server: McpServer, deps: ServerDependencies): void {
  server.registerTool(
    'get_candidate_profile',
    {
      title: 'Get candidate profile',
      description:
        'Retrieve the signed-in candidate\'s own profile, summary first. Detail sections ' +
        'are only included when requested through include; contact details require ' +
        'include: ["contact"]. CV file contents, document metadata and storage paths are ' +
        'never returned.',
      inputSchema: getCandidateProfileInput,
      outputSchema: candidateProfileSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runRead(deps, 'get_candidate_profile', candidateProfileSchema, async () => {
        const profile = await deps.api.get<any>('/profile');
        const summary = truncate(profile.summary ?? null, LIMITS.profileSummary);
        const include = [...new Set(args.include)] as ProfileSection[];

        const response: Record<string, unknown> = {
          summary: {
            fullName: profile.personal?.fullName ?? null,
            title: profile.title ?? null,
            summary: summary.value,
            summaryTruncated: summary.truncated,
            summaryOriginalLength:
              typeof profile.summary === 'string' ? profile.summary.length : 0,
            summaryLimit: LIMITS.profileSummary,
            years: Number(profile.years ?? 0),
            completion: Number(profile.completion ?? 0),
          },
        };

        const sections: Record<string, { total: number; returned: number; truncated: boolean }> =
          {};

        for (const section of include) {
          switch (section) {
            case 'contact': {
              response['contact'] = {
                email: profile.personal?.email ?? null,
                phone: profile.personal?.phone ?? null,
                city: profile.personal?.city ?? null,
                country: profile.personal?.country ?? null,
                linkedinUrl: profile.personal?.linkedinUrl ?? null,
                githubUrl: profile.personal?.githubUrl ?? null,
                portfolioUrl: profile.personal?.portfolioUrl ?? null,
              };
              sections['contact'] = { total: 1, returned: 1, truncated: false };
              break;
            }
            case 'skills': {
              const capped = limitCollection(profile.skills, LIMITS.profileSkills);
              response['skills'] = capped.items;
              sections['skills'] = sectionInfo(capped);
              break;
            }
            case 'education': {
              const capped = limitCollection(profile.education, MAX_EDUCATION);
              response['education'] = capped.items.map((entry: any) => ({
                id: String(entry.id),
                institution: String(entry.institution),
                degree: entry.degree ?? null,
                field: entry.field ?? null,
                startYear: entry.startYear ?? null,
                endYear: entry.endYear ?? null,
                grade: entry.grade ?? null,
              }));
              sections['education'] = sectionInfo(capped);
              break;
            }
            case 'experience': {
              const capped = limitCollection(profile.experiences, MAX_EXPERIENCES);
              response['experiences'] = capped.items.map((entry: any) => {
                const description = truncate(
                  entry.description ?? null,
                  LIMITS.experienceDescription,
                );
                return {
                  id: String(entry.id),
                  title: String(entry.title),
                  company: String(entry.company),
                  location: entry.location ?? null,
                  startYear: entry.startYear ?? null,
                  endYear: entry.endYear ?? null,
                  current: Boolean(entry.current),
                  description: description.value,
                  descriptionTruncated: description.truncated,
                  descriptionOriginalLength:
                    typeof entry.description === 'string' ? entry.description.length : 0,
                  descriptionLimit: LIMITS.experienceDescription,
                };
              });
              sections['experience'] = sectionInfo(capped);
              break;
            }
            case 'projects': {
              const capped = limitCollection(profile.projects, MAX_PROJECTS);
              response['projects'] = capped.items.map((entry: any) => {
                const description = truncate(
                  entry.description ?? null,
                  LIMITS.projectDescription,
                );
                return {
                  id: String(entry.id),
                  name: String(entry.name),
                  description: description.value,
                  descriptionTruncated: description.truncated,
                  descriptionOriginalLength:
                    typeof entry.description === 'string' ? entry.description.length : 0,
                  descriptionLimit: LIMITS.projectDescription,
                  url: entry.url ?? null,
                  year: entry.year ?? null,
                };
              });
              sections['projects'] = sectionInfo(capped);
              break;
            }
            case 'certifications': {
              const capped = limitCollection(profile.certifications, MAX_CERTIFICATIONS);
              response['certifications'] = capped.items.map((entry: any) => ({
                id: String(entry.id),
                name: String(entry.name),
                issuer: entry.issuer ?? null,
                year: entry.year ?? null,
                credentialUrl: entry.credentialUrl ?? null,
              }));
              sections['certifications'] = sectionInfo(capped);
              break;
            }
            case 'languages': {
              const capped = limitCollection(profile.languages, MAX_LANGUAGES);
              response['languages'] = capped.items.map((entry: any) => ({
                id: String(entry.id),
                language: String(entry.language),
                proficiency: entry.proficiency ?? null,
              }));
              sections['languages'] = sectionInfo(capped);
              break;
            }
            case 'preferences': {
              const roles = limitCollection(profile.targetRoles, MAX_TARGET_ROLES);
              const locations = limitCollection(profile.locationTiers, MAX_LOCATION_TIERS);
              response['preferences'] = {
                remote: Boolean(profile.remote),
                minSalary: Number(profile.minSalary ?? 0),
                employmentTypes: Array.isArray(profile.employmentTypes)
                  ? profile.employmentTypes.filter(
                      (entry: unknown): entry is string => typeof entry === 'string',
                    )
                  : [],
                excludeOnsite: Boolean(profile.excludeOnsite),
                excludeEntryLevel: Boolean(profile.excludeEntryLevel),
                targetRoles: roles.items.map((entry: any) => ({
                  role: String(entry.role),
                  priority: entry.priority ?? null,
                })),
                targetRolesTotal: roles.total,
                targetRolesTruncated: roles.truncated,
                locationTiers: locations.items.map((entry: any) => ({
                  region: String(entry.region),
                  tier: String(entry.tier),
                })),
                locationTiersTotal: locations.total,
                locationTiersTruncated: locations.truncated,
              };
              sections['preferences'] = {
                total: 1,
                returned: 1,
                truncated: roles.truncated || locations.truncated,
              };
              break;
            }
          }
        }

        response['sections'] = sections;
        return response;
      }),
  );
}
