<?php

declare(strict_types=1);

namespace With_Ignored;

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

#[CoversClass(Flags::class)]
final class FlagsTest extends TestCase
{
    public function test_it_reads_the_flags(): void
    {
        $this->assertFalse(Flags::covered());
        $this->assertTrue(Flags::enabled());
    }
}
