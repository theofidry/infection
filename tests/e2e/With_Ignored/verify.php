<?php

declare(strict_types=1);

$records = array_map(
    static fn (string $line): array => json_decode($line, true, flags: JSON_THROW_ON_ERROR),
    file('var/observations.jsonl'),
);
$runId = end($records)['runId'];
$current = array_filter($records, static fn (array $record): bool => $record['runId'] === $runId);
$byLine = [];

foreach ($current as $record) {
    $byLine[$record['mutation']['source']['startLine']] = $record;
}

$count = (int) $argv[1];
$standalone = isset($argv[2]);
$expectedStatus = $standalone ? 'killed by SA' : 'killed by tests';

if ($standalone) {
    $attempts = array_map(
        static fn (string $line): array => json_decode($line, true, flags: JSON_THROW_ON_ERROR),
        array_slice(file('var/tmp/infection.debug.jsonl'), (int) $argv[2]),
    );

    if (array_column($attempts, 'stage') !== ['static-analysis-initial', 'static-analysis-mutant']
        || $attempts[1]['mutationHash'] !== $byLine[26]['mutation']['id']
        || $byLine[26]['tests'] !== []
    ) {
        throw new RuntimeException('Expected only the analyser baseline and one mutant analysis.');
    }
}

if (count($current) !== $count || count($byLine) !== $count || $byLine[26]['detectionStatus'] !== $expectedStatus) {
    throw new RuntimeException('Unexpected population or duplicate mutation.');
}

$expected = [
    15 => [
        ['source' => '@infection-ignore-all', 'line' => 10, 'reasonCode' => null, 'explanation' => 'Legacy text'],
        ['source' => '@infection-ignore', 'line' => 14, 'reasonCode' => 'EQUIVALENT', 'explanation' => 'A, B.'],
        ['source' => 'ignoreSourceCodeByRegex', 'pattern' => 'return false;'],
        ['source' => 'ignoreSourceCodeByRegex', 'pattern' => 'return .*;'],
    ],
    21 => [
        ['source' => '@infection-ignore', 'line' => 18, 'reasonCode' => null, 'explanation' => null],
    ],
];

foreach (array_slice($expected, 0, $count - 1, true) as $line => $exclusions) {
    $record = $byLine[$line];

    if ($record['detectionStatus'] !== 'ignored'
        || $record['exclusions'] !== $exclusions
        || $record['decisiveProcess'] !== null
        || ($record['tests'] === []) !== ($standalone || $line === 21)
        || $record['mutation']['diff'] === ''
        || is_file('var/tmp/infection/mutant.' . $record['mutation']['id'] . '.infection.php')
    ) {
        throw new RuntimeException('Unexpected ignored mutation on line ' . $line);
    }
}
