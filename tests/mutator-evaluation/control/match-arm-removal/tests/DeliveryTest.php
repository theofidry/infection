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

namespace Control\MatchArmRemoval;

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../phpunit-only/ShippingZone.php';

#[CoversClass(Delivery::class)]
#[CoversClass(ShippingZone::class)]
final class DeliveryTest extends TestCase
{
    #[DataProvider('deliveryProvider')]
    public function test_it_charges_the_fee_for_the_delivery_method(Delivery $delivery, int $expected): void
    {
        $this->assertSame(
            $expected,
            $delivery->feeInCents(),
        );
    }

    public static function deliveryProvider(): iterable
    {
        yield 'pickup' => [Delivery::Pickup, 0];

        yield 'standard' => [Delivery::Standard, 500];

        yield 'express' => [Delivery::Express, 1200];
    }

    #[DataProvider('countryProvider')]
    public function test_it_selects_the_shipping_zone_for_the_destination(string $country, string $expected): void
    {
        $this->assertSame(
            $expected,
            ShippingZone::forCountry($country),
        );
    }

    public static function countryProvider(): iterable
    {
        yield 'Belgium' => ['BE', 'Benelux'];

        yield 'Netherlands' => ['NL', 'Benelux'];

        yield 'Luxembourg' => ['LU', 'Benelux'];

        yield 'France' => ['FR', 'France'];

        yield 'Canada' => ['CA', 'International'];
    }
}
