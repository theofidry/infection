<?php
/**
 * This code is licensed under the BSD 3-Clause License.
 *
 * Copyright (c) 2017, Maks Rafalko
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * * Redistributions of source code must retain the above copyright notice, this
 *   list of conditions and the following disclaimer.
 *
 * * Redistributions in binary form must reproduce the above copyright notice,
 *   this list of conditions and the following disclaimer in the documentation
 *   and/or other materials provided with the distribution.
 *
 * * Neither the name of the copyright holder nor the names of its
 *   contributors may be used to endorse or promote products derived from
 *   this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

declare(strict_types=1);

namespace Infection\Tests\Report\MutatorPerformance;

use function in_array;
use Infection\AbstractTestFramework\Coverage\TestLocation;
use Infection\Metrics\ResultsCollector;
use Infection\Mutant\DetectionStatus;
use Infection\Mutant\MutantExecutionResult;
use Infection\Mutator\Loop\For_;
use Infection\PhpParser\IgnoreAnnotation;
use Infection\Process\MutantProcess;
use Infection\Report\MutatorPerformance\MutatorPerformanceJsonLinesDataProducer;
use Infection\Tests\Mutant\MutantBuilder;
use Infection\Tests\Mutant\MutantExecutionResultBuilder;
use Infection\Tests\Mutation\MutationBuilder;
use function iterator_to_array;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use function Safe\json_decode;

#[CoversClass(MutatorPerformanceJsonLinesDataProducer::class)]
final class MutatorPerformanceJsonLinesDataProducerTest extends TestCase
{
    public function test_it_produces_one_json_object_per_mutation(): void
    {
        $collector = new ResultsCollector();
        $collector->collect(
            MutantExecutionResultBuilder::withCompleteTestData()
                ->withMutantHash('abc123def456789')
                ->withDetectionStatus(DetectionStatus::KILLED_BY_STATIC_ANALYSIS)
                ->withProcessCommandLine('vendor/bin/phpstan analyse')
                ->withProcessOutput('Analysis failed')
                ->withEvaluationHistory([
                    $this->createConfiguredStub(MutantProcess::class, ['getWallTimeInSeconds' => 1.25]),
                    $this->createConfiguredStub(MutantProcess::class, ['getWallTimeInSeconds' => 0.789]),
                ])
                ->build(),
            MutantExecutionResultBuilder::withMinimalTestData()
                ->withDetectionStatus(DetectionStatus::NOT_COVERED)
                ->withMutantHash('not-covered')
                ->withTests([
                    new TestLocation('Test::test_it', null, null),
                ])
                ->build(),
        );

        $lines = iterator_to_array(
            (new MutatorPerformanceJsonLinesDataProducer($collector, 'run-1'))->produce(),
            false,
        );

        $this->assertCount(2, $lines);
        $notCoveredRecord = json_decode($lines[1], true);

        $this->assertIsArray($notCoveredRecord);
        $this->assertSame(
            [
                'runId' => 'run-1',
                'mutation' => [
                    'id' => 'abc123def456789',
                    'mutatorName' => 'For_',
                    'mutatorClass' => For_::class,
                    'source' => [
                        'file' => '/path/to/src/Foo.php',
                        'startLine' => 10,
                        'endLine' => 15,
                    ],
                    'diff' => <<<'DIFF'
                        --- Original
                        +++ Mutated
                        @@ @@
                        -        for ($i = 0; $i < 10; $i++) {
                        -            echo $i;
                        -        }
                        +        // Mutated: removed for loop
                        DIFF,
                ],
                'tests' => [
                    [
                        'method' => 'FooTest::test_it_can_do_something',
                        'file' => '/path/to/tests/FooTest.php',
                        'executionTimeSeconds' => 0.123,
                    ],
                    [
                        'method' => 'FooTest::test_it_can_do_something_else',
                        'file' => '/path/to/tests/FooTest.php',
                        'executionTimeSeconds' => 0.456,
                    ],
                ],
                'detectionStatus' => 'killed by SA',
                'decisiveProcess' => [
                    'commandLine' => 'vendor/bin/phpstan analyse',
                    'output' => 'Analysis failed',
                    'runtimeSeconds' => 0.789,
                ],
            ],
            json_decode($lines[0], true),
        );
        $this->assertSame(
            [
                [
                    'method' => 'Test::test_it',
                    'file' => null,
                    'executionTimeSeconds' => null,
                ],
            ],
            $notCoveredRecord['tests'],
        );
        $this->assertSame('run-1', $notCoveredRecord['runId']);
    }

    public function test_it_reports_the_sources_of_an_ignored_mutation(): void
    {
        $mutation = MutationBuilder::withMinimalTestData()
            ->withIgnoreAnnotations(
                new IgnoreAnnotation(null, 2, null, 'Legacy explanation.'),
                new IgnoreAnnotation(['For_'], 8, 'TIMEOUT', null),
            )
            ->withTests([new TestLocation('Test::test_it', null, null)])
            ->build()
        ;
        $mutant = MutantBuilder::withMinimalTestData()->withMutation($mutation)->build();
        $collector = new ResultsCollector();
        $collector->collect(MutantExecutionResult::createFromIgnoredMutant($mutant, ['Assert::.*', '.*integer.*']));

        $lines = iterator_to_array(
            (new MutatorPerformanceJsonLinesDataProducer($collector, 'run-1'))->produce(),
        );
        $this->assertCount(1, $lines);

        /** @var array<string, mixed> $record */
        $record = json_decode($lines[0], true);

        $this->assertSame('ignored', $record['detectionStatus']);
        $this->assertNull($record['decisiveProcess']);
        $this->assertSame(
            [['method' => 'Test::test_it', 'file' => null, 'executionTimeSeconds' => null]],
            $record['tests'],
        );
        $this->assertSame(
            [
                ['source' => '@infection-ignore-all', 'line' => 2, 'reasonCode' => null, 'explanation' => 'Legacy explanation.'],
                ['source' => '@infection-ignore', 'line' => 8, 'reasonCode' => 'TIMEOUT', 'explanation' => null],
                ['source' => 'ignoreSourceCodeByRegex', 'pattern' => 'Assert::.*'],
                ['source' => 'ignoreSourceCodeByRegex', 'pattern' => '.*integer.*'],
            ],
            $record['exclusions'],
        );
    }

    public function test_it_reports_an_annotation_without_a_matching_pattern(): void
    {
        $mutation = MutationBuilder::withMinimalTestData()
            ->withIgnoreAnnotations(new IgnoreAnnotation(null, 3, null, null))
            ->build()
        ;
        $mutant = MutantBuilder::withMinimalTestData()->withMutation($mutation)->build();
        $collector = new ResultsCollector();
        $collector->collect(MutantExecutionResult::createFromIgnoredMutant($mutant));

        $lines = iterator_to_array(
            (new MutatorPerformanceJsonLinesDataProducer($collector, 'run-1'))->produce(),
        );

        /** @var array<string, mixed> $record */
        $record = json_decode($lines[0], true);

        $this->assertSame(
            [['source' => '@infection-ignore-all', 'line' => 3, 'reasonCode' => null, 'explanation' => null]],
            $record['exclusions'],
        );
    }

    #[DataProvider('detectionStatusProvider')]
    public function test_it_reports_whether_a_decisive_process_was_executed(
        DetectionStatus $status,
        bool $processWasExecuted,
    ): void {
        $collector = new ResultsCollector();
        $collector->collect(
            MutantExecutionResultBuilder::withMinimalTestData()
                ->withDetectionStatus($status)
                ->withEvaluationHistory($processWasExecuted ? [$this->createStub(MutantProcess::class)] : [])
                ->build(),
        );

        $lines = iterator_to_array(
            (new MutatorPerformanceJsonLinesDataProducer($collector, 'run-1'))->produce(),
            false,
        );
        $record = json_decode($lines[0], true);

        $this->assertIsArray($record);
        $this->assertSame($status->value, $record['detectionStatus']);
        $this->assertSame($processWasExecuted, $record['decisiveProcess'] !== null);
    }

    public static function detectionStatusProvider(): iterable
    {
        foreach (DetectionStatus::cases() as $status) {
            yield $status->value => [
                $status,
                !in_array($status, [
                    DetectionStatus::IGNORED,
                    DetectionStatus::NOT_COVERED,
                    DetectionStatus::SKIPPED,
                ], true),
            ];
        }
    }
}
