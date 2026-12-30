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

namespace Infection\Tests\PhpParser;

use Infection\Logger\MutationGeneration\MutationGenerationDiagnosticLogger;
use Infection\PhpParser\IgnoreAnnotation;
use function iterator_to_array;
use PhpParser\Comment;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

#[CoversClass(IgnoreAnnotation::class)]
final class IgnoreAnnotationTest extends TestCase
{
    public function test_it_reads_each_annotation_at_its_own_line_in_a_docblock(): void
    {
        $comment = new Comment\Doc(
            <<<'DOC'
                /**
                 * @infection-ignore Plus, Minus [EQUIVALENT] (Zero, even after round().)
                 * @infection-ignore FalseValue (Conditional.)
                 * @infection-ignore-all [TIMEOUT]
                 */
                DOC,
            42,
        );
        $logger = $this->createMock(MutationGenerationDiagnosticLogger::class);
        $logger->expects($this->never())->method('warning');

        $this->assertEquals(
            [
                new IgnoreAnnotation(['Plus', 'Minus'], 43, 'EQUIVALENT', 'Zero, even after round().'),
                new IgnoreAnnotation(['FalseValue'], 44, null, 'Conditional.'),
                new IgnoreAnnotation(null, 45, 'TIMEOUT', null),
            ],
            iterator_to_array(IgnoreAnnotation::inComment($comment, 'test.php', $logger)),
        );
    }

    #[DataProvider('annotationProvider')]
    public function test_it_preserves_the_scope_of_an_exclusion(
        string $text,
        IgnoreAnnotation $expected,
        ?string $warning = null,
    ): void {
        $logger = $this->createMock(MutationGenerationDiagnosticLogger::class);

        if ($warning === null) {
            $logger->expects($this->never())->method('warning');
        } else {
            $logger->expects($this->once())->method('warning')->with($warning);
        }

        $this->assertEquals(
            [$expected],
            iterator_to_array(IgnoreAnnotation::inComment(new Comment($text, 7), 'test.php', $logger)),
        );
    }

    public static function annotationProvider(): iterable
    {
        yield 'legacy text' => [
            '// @infection-ignore-all Legacy text.',
            new IgnoreAnnotation(null, 7, null, 'Legacy text.'),
        ];

        yield 'no metadata' => [
            '# @infection-ignore Plus,Minus',
            new IgnoreAnnotation(['Plus', 'Minus'], 7, null, null),
        ];

        yield 'explanation only' => [
            '/* @infection-ignore-all (  Comment.  ) */',
            new IgnoreAnnotation(null, 7, null, 'Comment.'),
        ];

        yield 'code only' => [
            '// @infection-ignore Plus [IRRELEVANT]',
            new IgnoreAnnotation(['Plus'], 7, 'IRRELEVANT', null),
        ];

        yield 'all mutators' => [
            '// @infection-ignore-all [UNTESTABLE] (External system.)',
            new IgnoreAnnotation(null, 7, 'UNTESTABLE', 'External system.'),
        ];

        yield 'adjacent fields' => [
            '// @infection-ignore Plus [ERROR](Details.)',
            new IgnoreAnnotation(['Plus'], 7, 'ERROR', 'Details.'),
        ];

        yield 'unterminated explanation for all mutators' => [
            '// @infection-ignore-all (Details.',
            new IgnoreAnnotation(null, 7, null, null),
            'Malformed ignore explanation at test.php:7.',
        ];

        yield 'lowercase code' => [
            '// @infection-ignore Plus [error] (Still excluded.)',
            new IgnoreAnnotation(['Plus'], 7, null, 'Still excluded.'),
            'Unknown ignore reason "error" at test.php:7.',
        ];

        yield 'missing closing bracket' => [
            '// @infection-ignore Plus [ERROR',
            new IgnoreAnnotation(['Plus'], 7, null, null),
            'Malformed ignore reason at test.php:7.',
        ];

        yield 'missing closing parenthesis' => [
            '// @infection-ignore Plus [ERROR] (Broken',
            new IgnoreAnnotation(['Plus'], 7, 'ERROR', null),
            'Malformed ignore explanation at test.php:7.',
        ];
    }

    public function test_it_matches_exact_names_or_all_mutators(): void
    {
        $named = new IgnoreAnnotation(['Plus', 'Minus'], 1, null, null);
        $all = new IgnoreAnnotation(null, 2, null, null);

        $this->assertTrue($named->appliesTo('Minus'));
        $this->assertFalse($named->appliesTo('minus'));
        $this->assertTrue($all->appliesTo('Plus'));
    }
}
