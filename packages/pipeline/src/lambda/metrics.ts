/**
 * CloudWatch metrics via Embedded Metric Format: a specially shaped log line that CloudWatch turns into a
 * metric. No PutMetricData calls, no extra IAM permission, no added latency — and the same line is still a
 * searchable log. Alarms in infra/modules/pipeline watch these.
 */
export function emitMetrics(
  env: string,
  metrics: Record<string, number>,
  extra: Record<string, unknown> = {},
) {
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: "GTE/Pipeline",
            Dimensions: [["Env"]],
            Metrics: Object.keys(metrics).map((Name) => ({ Name, Unit: "Count" })),
          },
        ],
      },
      Env: env,
      ...metrics,
      ...extra,
    }),
  );
}
