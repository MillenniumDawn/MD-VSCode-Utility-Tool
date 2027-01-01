import * as assert from 'assert';
import { parseHoi4File } from '../../../../hoiformat/hoiparser';
import { getEvents, ChildEvent, HOIEvent } from '../../../../previewdef/event/schema';
import { ConditionComplexExpr, conditionToString } from '../../../../hoiformat/condition';

// The structures below are transcribed from Millennium Dawn's events/00_arab_spring.txt and
// events/05_united_kingdom.txt. They cover what the workflow view needs the schema to keep:
// the option's own trigger gate, the event's trigger gate, and the condition guarding each
// individual event call.

function eventsOf(input: string): HOIEvent[] {
    const parsed = getEvents(parseHoi4File(input), 'test.txt');
    return Object.values(parsed.eventItemsByNamespace).reduce<HOIEvent[]>((a, b) => a.concat(b), []);
}

function byId(events: HOIEvent[], id: string): HOIEvent {
    const found = events.find(e => e.id === id);
    assert.ok(found, `expected an event with id ${id}`);
    return found!;
}

function childrenOf(event: HOIEvent, optionName: string): ChildEvent[] {
    const option = event.options.find(o => o.name === optionName);
    assert.ok(option, `expected an option named ${optionName}`);
    return option!.childEvents;
}

describe('previewdef/event/schema random and while calls', () => {
    it('finds the event call inside a random with its chance, without a chance effect line', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    random = {
                        chance = 50
                        country_event = { id = test.2 }
                    }
                }
            }
        `);

        const option = byId(events, 'test.1').options[0]!;
        const children = option.childEvents;
        assert.strictEqual(children.length, 1, 'expected the call inside the random to be discovered');
        assert.deepStrictEqual(
            { eventName: children[0]!.eventName, condition: children[0]!.condition, chances: children[0]!.chances, repeated: children[0]!.repeated },
            { eventName: 'test.2', condition: true, chances: [50], repeated: undefined },
        );

        // The chance is the block's metadata: it is not one of the effects, and the call is not
        // listed as something that always runs once.
        const folded = option.effects.find(e => e.kind === 'chance');
        assert.ok(folded, 'expected the random to survive as a chance fold');
        assert.deepStrictEqual(option.effects, [
            {
                kind: 'chance',
                chance: 50,
                items: [
                    { kind: 'line', scopeName: '{event_target}', content: 'country_event = { id = test.2 }' },
                ],
            },
        ]);
    });

    it('finds the event call inside a while and guards it with the limits around it', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    if = {
                        limit = { is_subject = yes }
                        while = {
                            limit = { has_war = yes }
                            country_event = { id = test.2 }
                        }
                    }
                }
            }
        `);

        const option = byId(events, 'test.1').options[0]!;
        const children = option.childEvents;
        assert.strictEqual(children.length, 1, 'expected the call inside the while to be discovered');
        assert.deepStrictEqual(
            { eventName: children[0]!.eventName, chances: children[0]!.chances, repeated: children[0]!.repeated },
            { eventName: 'test.2', chances: undefined, repeated: true },
        );
        assert.strictEqual(children[0]!.possibility, undefined, 'a while is not a random_list branch');
        const condition = conditionToString(children[0]!.condition);
        assert.ok(
            condition.includes('is_subject = yes') && condition.includes('has_war = yes'),
            `expected both guards on the call, got ${condition}`,
        );

        const looped = option.effects.find(e => e.kind === 'while');
        assert.ok(looped, 'expected the while to survive as a loop fold');
        const loopCondition = conditionToString((looped as { limit: ConditionComplexExpr }).limit);
        assert.ok(
            loopCondition.includes('is_subject = yes') && loopCondition.includes('has_war = yes'),
            `expected the loop head to carry the guard, got ${loopCondition}`,
        );
        const contents = option.effects.map(e => JSON.stringify(e));
        for (const content of contents) {
            assert.ok(!content.includes('"kind":"line"') || !content.includes('limit ='), `${content} states the limit as an effect`);
        }
    });

    it('keeps every enclosing chance as written when one random sits inside another', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    random = {
                        chance = "0.5"
                        random = {
                            chance = 80
                            country_event = { id = test.2 }
                        }
                    }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a');
        assert.strictEqual(children.length, 1);
        assert.deepStrictEqual(children[0]!.chances, ['0.5', 80]);
        assert.strictEqual(children[0]!.repeated, undefined);
    });
});

describe('previewdef/event/schema option triggers', () => {
    it('keeps the option trigger instead of discarding it', () => {
        const events = eventsOf(`
            add_namespace = arab_spring
            news_event = {
                id = arab_spring.1
                title = arab_spring.1.t
                is_triggered_only = yes
                major = yes
                option = {
                    trigger = { tag = FROM }
                    name = arab_spring.1.a
                }
                option = {
                    trigger = { NOT = { tag = FROM } }
                    name = arab_spring.1.b
                }
            }
        `);

        const event = byId(events, 'arab_spring.1');
        const a = event.options.find(o => o.name === 'arab_spring.1.a');
        const b = event.options.find(o => o.name === 'arab_spring.1.b');
        assert.ok(a && b);

        assert.strictEqual(conditionToString(a!.trigger), '[{event_target}]tag = FROM');
        assert.strictEqual(conditionToString(b!.trigger), 'ornot([{event_target}]tag = FROM)');
    });

    it('reports an ungated option as unconditional', () => {
        const events = eventsOf(`
            add_namespace = arab_spring
            country_event = {
                id = arab_spring.4
                title = arab_spring.4.t
                is_triggered_only = yes
                option = { name = arab_spring.4.a }
            }
        `);

        const event = byId(events, 'arab_spring.4');
        assert.strictEqual(event.options[0]!.trigger, true);
    });
});

describe('previewdef/event/schema event triggers', () => {
    it('keeps the event-level trigger block', () => {
        const events = eventsOf(`
            add_namespace = arab_spring
            country_event = {
                id = arab_spring.0
                title = arab_spring.0.t
                is_triggered_only = yes
                trigger = {
                    is_in_array = { global.arabic_countries = THIS.id }
                    NOT = { has_country_flag = AS_arab_spring_completed }
                }
                option = { name = arab_spring.0.a }
            }
        `);

        const trigger = conditionToString(byId(events, 'arab_spring.0').trigger);
        assert.ok(trigger.startsWith('and('), `expected an and folder, got ${trigger}`);
        assert.ok(trigger.includes('is_in_array'));
        assert.ok(trigger.includes('has_country_flag = AS_arab_spring_completed'));
    });

    it('reports an event with no trigger block as unconditional', () => {
        const events = eventsOf(`
            add_namespace = arab_spring
            country_event = {
                id = arab_spring.4
                title = arab_spring.4.t
                is_triggered_only = yes
            }
        `);
        assert.strictEqual(byId(events, 'arab_spring.4').trigger, true);
    });
});

describe('previewdef/event/schema child event conditions', () => {
    it('carries the if/else_if guard down onto each call', () => {
        const events = eventsOf(`
            add_namespace = arab_spring
            country_event = {
                id = arab_spring.0
                title = arab_spring.0.t
                is_triggered_only = yes
                option = {
                    name = arab_spring.0.a
                    if = {
                        limit = { is_subject = yes }
                        OVERLORD = { country_event = { id = arab_spring.3 days = 1 } }
                    }
                    else_if = {
                        limit = { NOT = { check_variable = { influence_array^0 = 0 } } }
                        var:influence_array^0 = {
                            country_event = { id = arab_spring.3 days = 1 }
                        }
                    }
                    news_event = arab_spring.1
                }
            }
        `);

        const children = childrenOf(byId(events, 'arab_spring.0'), 'arab_spring.0.a');

        // The unconditional call stays unconditional.
        const toOne = children.filter(c => c.eventName === 'arab_spring.1');
        assert.strictEqual(toOne.length, 1);
        assert.strictEqual(toOne[0]!.condition, true);

        // Both branches of the fork survive as separate edges, each carrying its own guard.
        const toThree = children.filter(c => c.eventName === 'arab_spring.3');
        assert.strictEqual(toThree.length, 2, 'expected the if and the else_if branch to stay apart');

        // tryMoveScope lowercases a named scope, so the if branch resolves to
        // `{event_target}.overlord` and the else_if branch to `{event_target}.{var:influence_array^0}`.
        const ifBranch = toThree.find(c => c.scopeName.includes('overlord'));
        const elseBranch = toThree.find(c => c.scopeName.includes('influence_array'));
        assert.ok(ifBranch && elseBranch, toThree.map(c => c.scopeName).join(' | '));

        assert.notStrictEqual(ifBranch!.condition, true);
        assert.ok(conditionToString(ifBranch!.condition).includes('is_subject = yes'));

        assert.notStrictEqual(elseBranch!.condition, true);
        // The else_if branch is the negation of the if limit, and-folded with its own limit.
        const elseText = conditionToString(elseBranch!.condition);
        assert.ok(elseText.includes('is_subject = yes'), elseText);
        assert.ok(elseText.includes('influence_array^0 = 0'), elseText);
        assert.strictEqual(ifBranch!.days, 1);
        assert.strictEqual(elseBranch!.days, 1);
    });

    it('keeps two differently guarded calls to the same event under the same scope apart', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    if = {
                        limit = { has_country_flag = alpha }
                        country_event = { id = test.2 days = 1 }
                    }
                    if = {
                        limit = { has_country_flag = beta }
                        country_event = { id = test.2 days = 1 }
                    }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a').filter(c => c.eventName === 'test.2');
        assert.strictEqual(children.length, 2, 'the uniqBy key must include the condition');
        const texts = children.map(c => conditionToString(c.condition)).sort();
        assert.ok(texts[0]!.includes('alpha'), texts.join(' | '));
        assert.ok(texts[1]!.includes('beta'), texts.join(' | '));
    });

    it('still collapses a genuinely duplicated call', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    country_event = { id = test.2 days = 1 }
                    country_event = { id = test.2 days = 1 }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a').filter(c => c.eventName === 'test.2');
        assert.strictEqual(children.length, 1);
    });

    it('reads a scope limit as the guard on the calls inside the scope, not as an effect', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    every_country = {
                        limit = { tag = GER }
                        country_event = { id = test.2 }
                    }
                    country_event = { id = test.3 }
                }
            }
        `);

        const option = byId(events, 'test.1').options[0]!;
        const two = option.childEvents.find(c => c.eventName === 'test.2');
        const three = option.childEvents.find(c => c.eventName === 'test.3');
        assert.ok(two && three, option.childEvents.map(c => c.eventName).join(' | '));

        // The limit picks the countries the scope reaches, so the call inside is guarded by it.
        assert.strictEqual(two!.scopeName, 'every_country');
        assert.notStrictEqual(two!.condition, true);
        assert.ok(conditionToString(two!.condition).includes('tag = GER'), conditionToString(two!.condition));

        // The call outside the scope block does not inherit that guard.
        assert.strictEqual(three!.condition, true);

        // The limit is a guard, never a line of the effects the option is sent.
        const effects = JSON.stringify(option.effects);
        assert.ok(!effects.includes('limit'), effects);
        assert.ok(effects.includes('tag = GER'), effects);
    });

    it('carries the guard onto a call fired from immediate', () => {
        const events = eventsOf(`
            add_namespace = ENG_inner_circle_charles
            country_event = {
                id = ENG_inner_circle_charles.01
                title = ENG_inner_circle_charles.01.t
                hidden = yes
                is_triggered_only = yes
                immediate = {
                    if = {
                        limit = { NOT = { has_completed_focus = ENG_harmony_doctrine } }
                        country_event = { id = ENG_inner_circle_charles.02 days = 30 }
                    }
                }
            }
        `);

        const event = byId(events, 'ENG_inner_circle_charles.01');
        assert.strictEqual(event.hidden, true);
        const children = event.immediate.childEvents;
        assert.strictEqual(children.length, 1);
        assert.strictEqual(children[0]!.eventName, 'ENG_inner_circle_charles.02');
        assert.strictEqual(children[0]!.days, 30);
        assert.ok(conditionToString(children[0]!.condition).includes('ENG_harmony_doctrine'));
    });

    // Transcribed from Millennium Dawn's league_collapse_events.11, which continues its chain from
    // `after` rather than from `immediate`. The block was not in the schema at all, so every call in
    // it was dropped and the events it fires looked like chains of their own.
    it('reads a call fired from the after block, through the hidden_effect around it', () => {
        const events = eventsOf(`
            add_namespace = league_collapse_events
            country_event = {
                id = league_collapse_events.11
                title = league_collapse_events.11.t
                is_triggered_only = yes
                option = {
                    name = league_collapse_events.11.a
                }
                after = {
                    swap_ideas = {
                        remove_idea = LEP_eight_provinces_allied_armies
                        add_idea = LEP_the_disunited_armies_1
                    }
                    hidden_effect = {
                        ANQ = { country_event = { id = league_collapse_events.13 hours = 5 } }
                        QIE = { country_event = { id = league_collapse_flavour_events.4 hours = 12 } }
                    }
                }
            }
        `);

        const event = byId(events, 'league_collapse_events.11');
        const children = event.after.childEvents;
        assert.deepStrictEqual(
            children.map(c => `${c.scopeName}:${c.eventName}:${c.hours}`),
            ['ANQ:league_collapse_events.13:5', 'QIE:league_collapse_flavour_events.4:12'],
        );
        // The option is left alone: the after block is the event's own, not part of any option.
        assert.strictEqual(childrenOf(event, 'league_collapse_events.11.a').length, 0);
        assert.ok(event.after.effects.length > 0, 'expected the after effects to be kept too');
    });

    it('carries the guard onto a call fired from after', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                after = {
                    if = {
                        limit = { is_subject = yes }
                        country_event = { id = test.2 days = 30 }
                    }
                }
            }
        `);

        const children = byId(events, 'test.1').after.childEvents;
        assert.strictEqual(children.length, 1);
        assert.strictEqual(children[0]!.eventName, 'test.2');
        assert.strictEqual(children[0]!.days, 30);
        assert.ok(conditionToString(children[0]!.condition).includes('is_subject = yes'));
    });

    it('reports an event without an after block as having nothing in it', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
            }
        `);

        const event = byId(events, 'test.1');
        assert.deepStrictEqual(event.after.childEvents, []);
        assert.deepStrictEqual(event.after.effects, []);
    });

    it('records the branch weight for a call inside random_list', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    random_list = {
                        70 = { country_event = { id = test.2 } }
                        30 = { country_event = { id = test.3 } }
                    }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a');
        const two = children.find(c => c.eventName === 'test.2');
        const three = children.find(c => c.eventName === 'test.3');
        assert.ok(two && three);
        assert.strictEqual(two!.possibility, 70);
        assert.strictEqual(three!.possibility, 30);
    });

    it('keeps a call inside a variable-weight random_list branch, with the weight as written', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    random_list = {
                        my_var = { country_event = { id = test.2 } }
                        70 = { country_event = { id = test.3 } }
                    }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a');
        assert.deepStrictEqual(children.map(c => [c.eventName, c.possibility]), [
            ['test.2', 'my_var'],
            ['test.3', 70],
        ]);
    });

    it('keeps a lone runtime weight and its guard on an event call', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                immediate = {
                    GER = {
                        if = {
                            limit = { has_war = yes }
                            random_list = { my_var = { country_event = { id = test.2 } } }
                        }
                    }
                }
            }
        `);
        const event = byId(events, 'test.1');
        assert.strictEqual(event.immediate.childEvents.length, 1);
        const child = event.immediate.childEvents[0];
        assert.strictEqual(child.eventName, 'test.2');
        assert.strictEqual(child.scopeName, 'GER');
        assert.strictEqual(child.possibility, 'my_var');
        assert.strictEqual(conditionToString(child.condition), '[GER]has_war = yes');
        assert.ok(JSON.stringify(event.immediate.effects).includes('"possibility":"my_var"'));
    });

    it('keeps the guard on a call inside a random_list nested in an if', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    if = {
                        limit = { is_subject = yes }
                        random_list = {
                            70 = { country_event = { id = test.2 } }
                            30 = { country_event = { id = test.3 } }
                        }
                    }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a');
        assert.strictEqual(children.length, 2);
        for (const child of children) {
            const condition = conditionToString(child.condition);
            assert.ok(
                condition.includes('is_subject = yes'),
                `${child.eventName} lost its guard: ${condition}`,
            );
            // The guard is stated once; the enclosing `if` is not folded onto itself.
            assert.strictEqual(condition.split('is_subject = yes').length - 1, 1, condition);
        }
    });

    it('keeps two calls to the same event apart when only the delay differs', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    country_event = { id = test.2 days = 1 }
                    country_event = { id = test.2 days = 30 }
                }
            }
        `);

        const children = childrenOf(byId(events, 'test.1'), 'test.1.a');
        assert.deepStrictEqual(children.map(c => c.days), [1, 30]);
    });
});

describe('previewdef/event/schema option effects', () => {
    it('keeps what the option does, with the structure that decides when it happens', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    trigger = { tag = FROM }
                    ai_chance = { factor = 10 }
                    add_political_power = 50
                    if = {
                        limit = { is_subject = yes }
                        set_country_flag = vassal_paid
                    }
                    random_list = {
                        30 = { add_stability = 0.05 }
                        70 = { add_war_support = 0.05 }
                    }
                    country_event = { id = test.2 days = 3 }
                }
            }
        `);

        const option = byId(events, 'test.1').options[0]!;
        const lines = option.effects.filter(e => e.kind === 'line');
        assert.deepStrictEqual(
            lines.map(l => (l as { content: string }).content),
            ['add_political_power = 50', 'country_event = { id = test.2 days = 3 }'],
        );

        const group = option.effects.find(e => e.kind === 'group');
        assert.ok(group, 'expected the if to survive as a group');
        assert.strictEqual(
            conditionToString((group as { condition: ConditionComplexExpr }).condition),
            '[{event_target}]is_subject = yes',
        );

        const choice = option.effects.find(e => e.kind === 'choice');
        assert.ok(choice, 'expected the random_list to survive as a choice');
        assert.deepStrictEqual(
            (choice as { items: { possibility: number }[] }).items.map(i => i.possibility),
            [30, 70],
        );
    });

    it('leaves the option own keys out of its effects', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = {
                    name = test.1.a
                    trigger = { tag = FROM }
                    ai_chance = { factor = 10 }
                    original_recipient_only = yes
                    add_political_power = 50
                }
            }
        `);

        const contents = byId(events, 'test.1').options[0]!.effects.map(e => JSON.stringify(e));
        assert.deepStrictEqual(contents.length, 1);
        for (const key of ['name', 'trigger', 'ai_chance', 'original_recipient_only']) {
            assert.ok(!contents[0]!.includes(key), `${key} must not be listed as an effect`);
        }
    });

    it('reads the immediate block the same way, since it has no card of its own', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                immediate = {
                    hidden_effect = { set_country_flag = seen }
                }
            }
        `);

        const effects = byId(events, 'test.1').immediate.effects;
        assert.deepStrictEqual(
            effects.map(e => (e as { content?: string }).content),
            ['set_country_flag = seen'],
        );
    });

    it('reports an empty option as having no effects', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                option = { name = test.1.a }
            }
        `);

        assert.deepStrictEqual(byId(events, 'test.1').options[0]!.effects, []);
    });
});

describe('previewdef/event/schema event-call months', () => {
    it('adds months to days and keeps hours, random delays and distinct calls', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                immediate = {
                    country_event = { id = test.2 months = 1 }
                    country_event = { id = test.2 months = 2 }
                    country_event = { id = test.2 months = 1 days = 2 hours = 3 random_days = 4 random_hours = 5 }
                }
            }
        `);
        const children = byId(events, 'test.1').immediate.childEvents;
        assert.deepStrictEqual(
            children.map(({ days, hours, randomDays, randomHours }) => ({ days, hours, randomDays, randomHours })),
            [
                { days: 30, hours: 0, randomDays: 0, randomHours: 0 },
                { days: 60, hours: 0, randomDays: 0, randomHours: 0 },
                { days: 32, hours: 3, randomDays: 4, randomHours: 5 },
            ],
        );
    });
});

describe('previewdef/event/schema event-call delays from a variable', () => {
    const delaysOf = (call: string) => {
        const events = eventsOf(`
            add_namespace = test
            country_event = { id = test.1 immediate = { ${call} } }
        `);
        const child = byId(events, 'test.1').immediate.childEvents[0];
        assert.ok(child, `expected a call in ${call}`);
        return [child.days, child.hours, child.randomDays, child.randomHours];
    };

    it('keeps the name of the variable', () => {
        assert.deepStrictEqual(
            delaysOf('country_event = { id = test.2 days = t_days hours = var:t_hours random_days = ROOT.r random_hours = r^0 }'),
            ['t_days', 'var:t_hours', 'ROOT.r', 'r^0'],
        );
    });

    it('adds the days and the months up, whichever of them is a variable', () => {
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 days = 5 months = var:m }'), ['5 + 30 * var:m', 0, 0, 0]);
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 days = var:d months = 2 }'), ['var:d + 60', 0, 0, 0]);
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 months = var:m }'), ['30 * var:m', 0, 0, 0]);
    });

    it('reads `random` as random hours', () => {
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 random = 6 }'), [0, 0, 0, 6]);
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 random = var:r }'), [0, 0, 0, 'var:r']);
        assert.deepStrictEqual(delaysOf('country_event = { id = test.2 random = 6 random_hours = 12 }'), [0, 0, 0, 12]);
    });

    it('skips a call that names no event', () => {
        const events = eventsOf(`
            add_namespace = test
            country_event = { id = test.1 immediate = { country_event = { days = 5 } } }
        `);
        assert.deepStrictEqual(byId(events, 'test.1').immediate.childEvents, []);
    });

    it('has no delay in the short form', () => {
        assert.deepStrictEqual(delaysOf('country_event = test.2'), [0, 0, 0, 0]);
        assert.deepStrictEqual(delaysOf('country_event = "test.2"'), [0, 0, 0, 0]);
    });
});

describe('previewdef/event/schema mean time to happen', () => {
    function mtthBaseOf(mtthBlock: string | undefined): number {
        const mtth = mtthBlock === undefined ? '' : `mean_time_to_happen = { ${mtthBlock} }`;
        const events = eventsOf(`
            add_namespace = test
            country_event = {
                id = test.1
                title = test.1.t
                is_triggered_only = yes
                ${mtth}
                option = { name = test.1.a }
            }
        `);
        return byId(events, 'test.1').meanTimeToHappenBase;
    }

    it('defaults to 1 when the event has no mean_time_to_happen block', () => {
        assert.strictEqual(mtthBaseOf(undefined), 1);
    });

    it('defaults to 1 for an empty block', () => {
        assert.strictEqual(mtthBaseOf(''), 1);
    });

    it('keeps nested modifier factors separate from the base duration', () => {
        assert.strictEqual(
            mtthBaseOf('modifier = { factor = 1.5 has_idea = economic_boom } modifier = { factor = 0 has_war = yes }'),
            1,
        );
        assert.strictEqual(mtthBaseOf('days = 2 months = 1 modifier = { factor = 100 has_war = yes }'), 32);
    });

    it('reads a single unit as the days it stands for', () => {
        assert.strictEqual(mtthBaseOf('days = 5'), 5);
        assert.strictEqual(mtthBaseOf('months = 2'), 60);
        assert.strictEqual(mtthBaseOf('years = 1'), 365);
    });

    it('adds mixed units instead of letting the first one win', () => {
        assert.strictEqual(mtthBaseOf('days = 2 months = 1'), 32);
        assert.strictEqual(mtthBaseOf('days = 1 months = 1 years = 1'), 396);
        assert.strictEqual(mtthBaseOf('years = 2 months = 1 days = 5'), 765);
    });

    it('treats an explicit zero as a component, not as a missing key', () => {
        assert.strictEqual(mtthBaseOf('days = 0 months = 0 years = 0'), 0);
        assert.strictEqual(mtthBaseOf('days = 0'), 0);
        assert.strictEqual(mtthBaseOf('months = 0'), 0);
        assert.strictEqual(mtthBaseOf('years = 0'), 0);
        assert.strictEqual(mtthBaseOf('days = 0 months = 1 years = 0'), 30);
        assert.strictEqual(mtthBaseOf('days = 0 months = 0 years = 1'), 365);
    });

    it('keeps factor above base, and both above the units', () => {
        assert.strictEqual(mtthBaseOf('base = 30'), 30);
        assert.strictEqual(mtthBaseOf('base = 10 factor = 5'), 5);
        assert.strictEqual(mtthBaseOf('base = 10 days = 2 months = 1'), 10);
        assert.strictEqual(mtthBaseOf('factor = 4 days = 2 months = 1'), 4);
        assert.strictEqual(mtthBaseOf('factor = 0 base = 10 days = 2 months = 1'), 0);
        assert.strictEqual(mtthBaseOf('base = 0 days = 2 months = 1'), 0);
    });

    it('keeps rounding down, a month floored before it is multiplied', () => {
        assert.strictEqual(mtthBaseOf('days = 2.7'), 2);
        assert.strictEqual(mtthBaseOf('months = 1.5'), 30);
        assert.strictEqual(mtthBaseOf('days = 2.7 months = 1.9'), 32);
    });
});
