import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

export interface DbClientOptions {
  region: string;
  /** Set only for DynamoDB Local. In AWS, credentials come from the Lambda execution role (IAM) — no secrets. */
  endpoint?: string | undefined;
}

export function createDynamoClients({ region, endpoint }: DbClientOptions) {
  const raw = new DynamoDBClient({
    region,
    ...(endpoint
      ? {
          endpoint,
          // DynamoDB Local accepts any credentials. Static dummy values also guarantee a local run can never
          // pick up a real AWS profile from the environment by accident.
          credentials: { accessKeyId: "local", secretAccessKey: "local" },
        }
      : {}),
    maxAttempts: 5, // SDK retries throttling/5xx with backoff
  });
  const doc = DynamoDBDocumentClient.from(raw, {
    marshallOptions: { removeUndefinedValues: true },
  });
  return { raw, doc };
}
