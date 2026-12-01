import { InterventionType, OverallStatus, Phase, SponsorClass } from "@gte/shared";
import { z } from "zod";

/**
 * The slice of a ClinicalTrials.gov v2 study we depend on — validated at the edge before anything touches
 * our database.
 *
 * Strategy: strict where we depend on meaning (ids, enums, structure), loose everywhere else.
 *  - `z.looseObject` keeps unknown keys, so upstream *adding* fields never breaks us.
 *  - Enums are strict, so upstream *changing meaning* (a new status value) is caught, not guessed at.
 *    A record that fails is quarantined by the sync, not dropped silently and not allowed to fail the batch.
 */

const DateStruct = z.looseObject({
  date: z.string(),
  type: z.enum(["ACTUAL", "ESTIMATED"]).optional(),
});

const Org = z.looseObject({ name: z.string(), class: SponsorClass.optional() });

export const RawStudy = z.looseObject({
  protocolSection: z.looseObject({
    identificationModule: z.looseObject({
      nctId: z.string(),
      briefTitle: z.string(),
      officialTitle: z.string().optional(),
      acronym: z.string().optional(),
    }),
    statusModule: z.looseObject({
      overallStatus: OverallStatus,
      lastKnownStatus: OverallStatus.optional(),
      statusVerifiedDate: z.string().optional(),
      whyStopped: z.string().optional(),
      startDateStruct: DateStruct.optional(),
      primaryCompletionDateStruct: DateStruct.optional(),
      completionDateStruct: DateStruct.optional(),
      studyFirstPostDateStruct: DateStruct.optional(),
      lastUpdatePostDateStruct: DateStruct.optional(),
    }),
    sponsorCollaboratorsModule: z
      .looseObject({
        leadSponsor: Org.optional(),
        collaborators: z.array(Org).optional(),
      })
      .optional(),
    descriptionModule: z
      .looseObject({
        briefSummary: z.string().optional(),
        detailedDescription: z.string().optional(),
      })
      .optional(),
    conditionsModule: z
      .looseObject({
        conditions: z.array(z.string()).optional(),
        keywords: z.array(z.string()).optional(),
      })
      .optional(),
    designModule: z
      .looseObject({
        studyType: z.string().optional(),
        phases: z.array(Phase).optional(),
        designInfo: z
          .looseObject({
            allocation: z.string().optional(),
            interventionModel: z.string().optional(),
            primaryPurpose: z.string().optional(),
            maskingInfo: z.looseObject({ masking: z.string().optional() }).optional(),
          })
          .optional(),
        enrollmentInfo: z
          .looseObject({
            count: z.number().int().nonnegative().optional(),
            type: z.enum(["ACTUAL", "ESTIMATED"]).optional(),
          })
          .optional(),
      })
      .optional(),
    armsInterventionsModule: z
      .looseObject({
        interventions: z
          .array(
            z.looseObject({
              type: InterventionType,
              name: z.string(),
              description: z.string().optional(),
              otherNames: z.array(z.string()).optional(),
            }),
          )
          .optional(),
      })
      .optional(),
    eligibilityModule: z
      .looseObject({
        eligibilityCriteria: z.string().optional(),
        healthyVolunteers: z.boolean().optional(),
        sex: z.string().optional(),
        minimumAge: z.string().optional(),
        maximumAge: z.string().optional(),
      })
      .optional(),
    contactsLocationsModule: z
      .looseObject({
        locations: z
          .array(
            z.looseObject({
              facility: z.string().optional(),
              city: z.string().optional(),
              state: z.string().optional(),
              country: z.string().optional(),
              status: z.string().optional(),
              geoPoint: z.looseObject({ lat: z.number(), lon: z.number() }).optional(),
              // `contacts` (names, emails, phones) is intentionally not read — see Trial docs.
            }),
          )
          .optional(),
      })
      .optional(),
  }),
  derivedSection: z
    .looseObject({
      conditionBrowseModule: z
        .looseObject({ meshes: z.array(z.looseObject({ term: z.string() })).optional() })
        .optional(),
    })
    .optional(),
  hasResults: z.boolean().optional(),
});
export type RawStudy = z.infer<typeof RawStudy>;

/** One page of the v2 /studies endpoint. `studies` stays `unknown[]` so each study is validated separately. */
export const StudiesPage = z.looseObject({
  studies: z.array(z.unknown()),
  nextPageToken: z.string().optional(),
  totalCount: z.number().optional(),
});
export type StudiesPage = z.infer<typeof StudiesPage>;
