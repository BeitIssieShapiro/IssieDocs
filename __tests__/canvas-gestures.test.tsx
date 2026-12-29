// Drives the canvas's touch handlers through whole gestures. A drag that is not finished leaves the
// canvas ignoring every later touch, until the page is left and opened again.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('@shopify/react-native-skia', () => {
    const PathVerb = { Move: 0, Line: 1 };
    const makePath = () => {
        const cmds: number[][] = [];
        return {
            moveTo: (x: number, y: number) => { cmds.push([0, x, y]); },
            lineTo: (x: number, y: number) => { cmds.push([1, x, y]); },
            reset: () => { cmds.length = 0; },
            toCmds: () => cmds.map(c => [...c]),
            close: () => { }, op: () => { }, addRect: () => { }, toSVGString: () => '',
        };
    };
    return {
        Canvas: 'SkiaCanvas', Path: 'SkiaPath', Image: 'SkiaImage', Rect: 'SkiaRect', Group: 'SkiaGroup', BlurMask: 'BlurMask',
        useCanvasRef: () => ({ current: null }), PathVerb,
        Skia: { Path: { Make: makePath }, XYWHRect: () => ({}) },
        PathOp: {}, BlendMode: {}, ClipOp: {}, PaintStyle: {}, ColorType: {}, AlphaType: {}, ImageFormat: {},
    };
});
jest.mock('react-native-reanimated', () => {
    const { useRef } = require('react');
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View, createAnimatedComponent: (c: any) => c },
        useSharedValue: (value: any) => {
            const sv = useRef(undefined);
            sv.current ??= { value, modify(f: any) { this.value = f(this.value) ?? this.value; } };
            return sv.current;
        },
        useAnimatedStyle: () => ({}),
        withTiming: (v: any) => v,
    };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: any, ...args: any[]) => f(...args) }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'SvgPath' }));
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('@react-native-clipboard/clipboard', () => ({ __esModule: true, default: { hasString: async () => false } }));
jest.mock('../src/canvas/canvas-elements', () => ({ Lines: 'Lines', VLines: 'VLines', MoveIcon: 'MoveIcon' }));
jest.mock('../src/canvas/text-element', () => 'TextElement');
jest.mock('../src/canvas/text-format-bar', () => ({ FORMAT_BAR_HEIGHT: 40, formatBarWidth: () => 100, TextFormatBar: 'TextFormatBar' }));
jest.mock('../src/common/icons', () => ({ MyIcon: 'MyIcon' }));
jest.mock('../src/elements', () => ({ dimensions: {}, textSizes: [] }));
jest.mock('../src/fonts', () => ({ AVAILABLE_FONTS: [] }));
jest.mock('../src/filesystem', () => ({ FileSystem: { StaticPages: {} } }));
jest.mock('../src/log', () => ({ trace: () => { } }));

import Canvas from '../src/canvas/canvas';
import { ElementTypes } from '../src/canvas/types';

const piece = { id: 'I1', x: 100, y: 100, width: 100, height: 100 };

function setup(currentElementType: ElementTypes) {
    const calls = {
        onSketchStart: jest.fn(), onSketchStep: jest.fn(), onSketchEnd: jest.fn(), onCanvasClick: jest.fn(),
        onMoveElement: jest.fn(), onMoveEnd: jest.fn(), onMoveCanvas: jest.fn(), onZoom: jest.fn(),
        onDeleteElement: jest.fn(), onTextChanged: jest.fn(),
    };
    let tree: any;
    act(() => {
        tree = renderer.create(<Canvas testID="canvas" style={{}} {...calls} paths={[]} texts={[]} lines={[]} tables={[]}
            elements={[]} overlays={[]} images={[{ ...piece }]} currentEdited={{}} currentElementType={currentElementType}
            canvasWidth={500} canvasHeight={500} ratio={1} zoom={1} offset={{ x: 0, y: 0 }} sideMargin={0} canvasTop={0}
            sketchColor="#000000" sketchStrokeWidth={2} background={undefined} /> as any);
    });
    const h = tree.root.findAll((n: any) => n.props.testID === 'canvas' && n.props.onResponderGrant)[0].props;

    let time = 1000;
    let previous: number[][] = [];
    const event = (points: number[][]) => {
        time += 20;
        const touches = points.map(([x, y], i) => ({
            identifier: i, pageX: x, pageY: y, startPageX: x, startPageY: y, currentPageX: x, currentPageY: y,
            previousPageX: (previous[i] ?? [x])[0], previousPageY: (previous[i] ?? [x, y])[1],
        }));
        previous = points;
        const bank = touches.map(t => ({ ...t, touchActive: true, startTimeStamp: 1, currentTimeStamp: time, previousTimeStamp: time - 20 }));
        return {
            nativeEvent: { touches, changedTouches: touches, pageX: points[0]?.[0], pageY: points[0]?.[1], timestamp: time },
            touchHistory: {
                touchBank: bank, numberActiveTouches: points.length,
                indexOfSingleActiveTouch: points.length === 1 ? 0 : -1, mostRecentTimeStamp: time,
            },
            persist: () => { },
        } as any;
    };
    // the steps are lists of fingers; returns whether the canvas took the touch
    const gesture = (steps: number[][][], end: 'release' | 'terminate' = 'release') => {
        h.onStartShouldSetResponderCapture?.(event(steps[0]));
        if (!h.onStartShouldSetResponder(event(steps[0]))) return false;
        act(() => {
            h.onResponderGrant(event(steps[0]));
            steps.slice(1).forEach(s => h.onResponderMove(event(s)));
            (end === 'release' ? h.onResponderRelease : h.onResponderTerminate)(event([]));
            jest.advanceTimersByTime(1000);
        });
        return true;
    };
    return { calls, gesture };
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => { });
});
afterEach(() => jest.useRealTimers());

describe('dragging a piece (select tool)', () => {
    const start = [150, 150];
    const cases: [string, number[][][], 'release' | 'terminate'][] = [
        ['and dropping it', [[start], [[200, 200]]], 'release'],
        ['and back to where it was', [[start], [[200, 200]], [start]], 'release'],
        ['when a second finger lands', [[start], [[200, 200]], [[200, 200], [300, 300]], [[190, 190], [320, 320]]], 'release'],
        ['when the system takes the touch away', [[start], [[200, 200]]], 'terminate'],
    ];
    it.each(cases)('%s: the move ends, and the next touch works', (_name, steps, end) => {
        const { calls, gesture } = setup(ElementTypes.Cut);
        expect(gesture(steps, end)).toBe(true);
        expect(calls.onMoveElement).toHaveBeenCalled();
        expect(calls.onMoveEnd).toHaveBeenCalledTimes(1);
        expect(calls.onCanvasClick).not.toHaveBeenCalled();

        expect(gesture([[[400, 400]]])).toBe(true);
        expect(calls.onCanvasClick).toHaveBeenCalledTimes(1);
    });
});

describe('drawing', () => {
    const loop = [[[100, 300]], [[200, 300]], [[200, 400]], [[100, 300]]];
    it('keeps a stroke that ends exactly where it started', () => {
        const { calls, gesture } = setup(ElementTypes.Sketch);
        gesture(loop);
        expect(calls.onSketchEnd).toHaveBeenCalledTimes(1);
    });

    it('keeps a stroke cut short by the system, and starts the next one on its own', () => {
        const { calls, gesture } = setup(ElementTypes.Sketch);
        gesture(loop.slice(0, 3), 'terminate');
        gesture([[[300, 50]], [[350, 50]], [[400, 50]]]);
        expect(calls.onSketchEnd).toHaveBeenCalledTimes(2);
        expect(calls.onSketchEnd.mock.calls[1][0][0]).toEqual([0, 300, 50]);
    });
});

it('a tap fills once; a cancelled touch does not', () => {
    const { calls, gesture } = setup(ElementTypes.Fill);
    gesture([[[300, 300]]]);
    gesture([[[300, 300]]], 'terminate');
    expect(calls.onCanvasClick).toHaveBeenCalledTimes(1);
});
