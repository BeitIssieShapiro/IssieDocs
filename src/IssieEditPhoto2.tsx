import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    ImageSize,
    Keyboard,
    NativeModules,
    PermissionsAndroid,
    PixelRatio,
    Platform,
    StyleSheet,
    TouchableOpacity,
    View,
    useWindowDimensions,
} from 'react-native';
import * as RNFS from 'react-native-fs';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';

import { Settings } from "./new-settings"
import * as Progress from 'react-native-progress';
import Share from 'react-native-share';
import { StackScreenProps } from '@react-navigation/stack';
import { CurrentEdited, ElementBase, ElementTypes, MoveTypes, Offset, SketchElement, SketchElementAttributes, SketchImage, SketchLine, SketchOverlay, SketchPath, SketchPoint, SketchTable, SketchText, TableContext } from './canvas/types';
import { toShareFileName } from './share-file-name';
import { capturePiece, computeFill, NormRect, PageSnapshot } from './canvas/raster';
import Canvas from './canvas/canvas';
import { replayPageQueue } from './canvas/page-state';
import { cutPolygon, cutPlanIsEmpty, isEraserPath, planCut, splitStrokeByPieces, textCenter, topPieceAt } from './canvas/pieces';
import { applySpanStyle, scaleSpanSizes, SpanStyle, updateSpansForEdit } from './canvas/text-spans';
import DoQueue from './do-queue';
import { FileSystem } from './filesystem';
//import { trace } from './log';
import { arrLast, pageTitleAddition, setNavParam } from './utils';
import { AppText, colors, dimensions, getImageDimensions, getRoundedButton, globalStyles, Icon, semanticColors, Spacer } from './elements';
import EditorToolbar from './editor-toolbar';
import { getNewPage, SRC_CAMERA, SRC_FILE, SRC_GALLERY, SRC_RENAME } from './newPage';
import { EditModes, RootStackParamList } from './types';
import { backupElement, calcEffectiveHorizontalLines, calcRatio, cloneElem, getId, joinPath, restoreElement, tableColWidth, tableHeight, tableRowHeight, tableWidth, wait } from './canvas/utils';
import { MARKER_TRANSPARENCY_CONSTANT } from './svg-icons';
import { fTranslate, isRTL, translate, useKeyboardLanguage } from './lang';
import { speechTranscriptionEmitter, SpeechTranscription } from './use-transcription';
import { AVAILABLE_FONTS } from './fonts';
import { FileContextMenu } from './file-context-menu';
import { AudioElement2 } from './audio-elem-new';
import { Text } from 'react-native';
import { migrateMetadata } from './state-migrate';
import { PathCommand, scale } from '@shopify/react-native-skia';
import { getSetting, SCROLL_BUTTONS, KB_SPEAK_DICTATE, SPEAK_DICTATE_MODE, textStylingOn } from './settings';
import Clipboard from '@react-native-clipboard/clipboard';
import { useMessageBox } from './message';
import { MyIcon } from './common/icons';
import { generatePDF } from './pdf';
import { analyticEvent, LocalAnalyticEvent } from './common/firebase';
import { CanvasScroll } from './canvas/canvas-elements';
import { categorizeCount } from '@beitissieshapiro/issie-shared';
import FloatingSpeechButtons from './FloatingSpeechButtons';
import { PageNavigator } from './page-navigator';

// Fill and cut are usually done sooner than this: the busy sign shows only when they are not.
// The delay runs on the UI thread, since a JS timer can't fire while they block the JS thread.
const RASTER_BUSY_DELAY_MS = 500;
const rasterBusyEntering = FadeIn.delay(RASTER_BUSY_DELAY_MS).duration(150).reduceMotion(ReduceMotion.Never);

type EditPhotoScreenProps = StackScreenProps<RootStackParamList, 'EditPhoto'>;

export function IssieEditPhoto2({ route, navigation }: EditPhotoScreenProps) {
    const { page, folder, share, shareAsImages, goHome, pageIndex, insets, headerHeight } = route.params;

    // -------------------------------------------------------------------------
    //                          STATE & REFS
    // -------------------------------------------------------------------------
    const [paths, setPaths] = useState<SketchPath[]>([]);
    const [lines, setLines] = useState<SketchLine[]>([]);
    const [texts, setTexts] = useState<SketchText[]>([]);
    const [images, setImages] = useState<SketchImage[]>([]);
    const [tables, setTables] = useState<SketchTable[]>([]);
    const [audios, setAudios] = useState<SketchElement[]>([]);
    const [overlays, setOverlays] = useState<SketchOverlay[]>([]);
    const [selectionRect, setSelectionRect] = useState<NormRect | undefined>();
    const [selectionLasso, setSelectionLasso] = useState<SketchPoint[] | undefined>();
    const [cutShape, setCutShape] = useState<"rect" | "lasso">("rect");
    const [background, setBackground] = useState<number | undefined>();

    const [currentEdited, setCurrentEdited] = useState<CurrentEdited>({});

    const windowSize = useWindowDimensions();

    const [canvasSize, setCanvasSize] = useState<ImageSize>({ width: -1, height: -1 })
    const [originalBgImageHeight, setOriginalBgImageHeight] = useState<number>(-1);
    const [pageHeightAddition, setPageHeightAddition] = useState<number>(0);
    const kbLanguage = useKeyboardLanguage();
    const [keyboardHeight, setKeyboardHeight] = useState<number>(0);
    const [keyboardTop, setKeyboardTop] = useState<number>(0);
    const [isRecording, setIsRecording] = useState<boolean>(false);
    const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
    const [toolbarHeight, setToolbarHeight] = useState<number>(dimensions.toolbarHeight);
    const [floatingToolbarHeight, setFloatingToolbarHeight] = useState<number>(0);

    const [ratio, setRatio] = useState<number>(1);
    const [zoom, setZoom] = useState<number>(1);
    const [status, setStatus] = useState<string>("");
    const [moveCanvas, setMoveCanvas] = useState<Offset>({ x: 0, y: 0 });
    const [mode, setMode] = useState<EditModes>(EditModes.Text);
    const [eraseMode, setEraseMode] = useState<boolean>(false);
    const [openContextMenu, setOpenContextMenu] = useState<boolean>(false);
    const [showPageNavigator, setShowPageNavigator] = useState<boolean>(false);
    const [hasLock, setHasLock] = useState<boolean>(false);
    const [currentFile, setCurrentFile] = useState<string>(page.defaultSrc);
    const [currPageIndex, setCurrPageIndex] = useState<number>(pageIndex ?? 0);
    const [busy, setBusy] = useState<boolean>(false);
    const [rasterBusy, setRasterBusy] = useState<boolean>(false);
    const [toast, setToast] = useState<string | undefined>(undefined);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [canvasTop, setCanvasTop] = useState<number>(headerHeight + insets.top + toolbarHeight + dimensions.toolbarMargin);


    const pageRef = useRef(page);
    const metaDataUri = useRef("");
    const currPageIndexRef = useRef(pageIndex ?? 0);
    const currentFileRef = useRef(currentFile);
    const queue = useRef(new DoQueue(async (attachName: string) => {
        //console.log("File Evicted from queue");
        await FileSystem.main.deleteAttachedFile(pageRef.current, currPageIndexRef.current, attachName);
    }));

    const modeRef = useRef<EditModes>(mode);
    const canvasRef = useRef<any>(null);
    const toolbarRef = useRef<any>(null);
    const windowSizeRef = useRef(windowSize);
    useEffect(() => {
        windowSizeRef.current = windowSize;
        calcCanvasRatio(currentFileRef.current);
    }, [windowSize.width, windowSize.height]);
    const toolbarHeightRef = useRef(toolbarHeight);
    const canvasTopRef = useRef(canvasTop);


    const [fontSize, setFontSize] = useState<number>(35);
    const [textAlignment, setTextAlignment] = useState<string>(isRTL() ? "Right" : "Left");
    const [textFont, setTextFont] = useState<string | undefined>(undefined);
    const [textBold, setTextBold] = useState<boolean>(false);
    const [textItalic, setTextItalic] = useState<boolean>(false);
    const [textUnderline, setTextUnderline] = useState<boolean>(false);
    const [strokeWidth, setStrokeWidth] = useState<number>(2);
    const [markerWidth, setMarkerWidth] = useState<number>(20);
    const [rulerStrokeWidth, setRulerStrokeWidth] = useState<number>(2);

    const [sideMargin, setSideMargin] = useState<number>(dimensions.minSideMargin);
    const calcCanvasSeqRef = useRef(0);
    const [brushColor, setBrushColor] = useState<string>(colors.black);
    const [rulerColor, setRulerColor] = useState<string>(colors.black);
    const [markerColor, setMarkerColor] = useState<string>(colors.yellow);
    const [textColor, setTextColor] = useState<string>(colors.black);
    const [tableColor, setTableColor] = useState<string>(colors.blue);
    const [fillColor, setFillColor] = useState<string>(colors.yellow);

    const [shareProgress, setShareProgress] = useState<number>(-1)
    const [shareProgressPage, setShareProgressPage] = useState<number>(1)

    // Share orchestration state
    const [sharingPageIndex, setSharingPageIndex] = useState<number>(-1)
    const [sharingMode, setSharingMode] = useState<'pdf' | 'images' | 'print'>('pdf')
    const [readyToCapture, setReadyToCapture] = useState<boolean>(false)
    const sharingDataUrlsRef = useRef<any[]>([])
    const sharingNameRef = useRef<string>('')
    const printFromRef = useRef({ page: 0, mode: EditModes.Text }) // printing returns to the page and tool it was started from


    // Corresponding Refs
    const linesRef = useRef(lines);
    const pathsRef = useRef(paths);
    const textsRef = useRef(texts);
    const imagesRef = useRef(images);
    const tablesRef = useRef(tables);
    const audiosRef = useRef(audios);
    const overlaysRef = useRef(overlays);
    const backgroundRef = useRef(background);
    const selectionStartRef = useRef<SketchPoint | undefined>(undefined);
    const selectionRectRef = useRef<NormRect | undefined>(undefined);
    const selectionLassoRef = useRef<SketchPoint[] | undefined>(undefined);
    const cutShapeRef = useRef(cutShape);
    const rasterBusyRef = useRef(false);
    // the selected paper piece (select tool): shows its move/copy/delete controls
    const activePieceIdRef = useRef<string | undefined>(undefined);
    // A selection (select tool) not yet acted on: its cut is the last queue entry, but nothing is
    // changed until it is moved, deleted or copied - deselecting discards it, and it is never saved.
    const pendingCutRef = useRef<{ cutId: string; pieceId: string; entry: any } | undefined>(undefined);
    const currentEditedRef = useRef<CurrentEdited>(currentEdited);
    const canvasSizeRef = useRef<ImageSize>(canvasSize);
    const eraseModeRef = useRef<boolean>(false);

    const ratioRef = useRef(ratio);
    const keyboardHeightRef = useRef(keyboardHeight);
    const keyboardTopRef = useRef(0);

    const fontSizeRef = useRef(fontSize);
    const textAlignmentRef = useRef(textAlignment);
    const textFontRef = useRef(textFont);
    const textBoldRef = useRef(textBold);
    const textItalicRef = useRef(textItalic);
    const textUnderlineRef = useRef(textUnderline);
    const strokeWidthRef = useRef(strokeWidth);
    const rulerStrokeWidthRef = useRef(rulerStrokeWidth);
    const markerWidthRef = useRef(markerWidth);
    const sideMarginRef = useRef(sideMargin);
    const brushColorRef = useRef(brushColor);
    const rulerColorRef = useRef(rulerColor);
    const markerColorRef = useRef(markerColor);
    const textColorRef = useRef(textColor);
    const tableColorRef = useRef(tableColor);
    const fillColorRef = useRef(fillColor);
    const moveCanvasRef = useRef(moveCanvas);
    const moveRepeatRef = useRef<{ offset: Offset, interval: ReturnType<typeof setInterval> } | undefined>(undefined);
    const isDraggingElementRef = useRef(false);
    const zoomRef = useRef(zoom);
    const pageHeightAdditionRef = useRef(0);
    const originalBgImageHeightRef = useRef(originalBgImageHeight);

    const dragToMoveCanvasRef = useRef<{
        initialOffset: Offset;
        initialPt: SketchPoint;
    } | undefined>(undefined)


    // -------------------------------------------------------------------------
    //                          EFFECTS
    // -------------------------------------------------------------------------

    useEffect(() => {
        //trace("Refs change", mode)
        modeRef.current = mode;
        fontSizeRef.current = fontSize;
        textAlignmentRef.current = textAlignment;
        textFontRef.current = textFont;
        textBoldRef.current = textBold;
        textItalicRef.current = textItalic;
        textUnderlineRef.current = textUnderline;
        strokeWidthRef.current = strokeWidth;
        rulerStrokeWidthRef.current = rulerStrokeWidth;
        markerWidthRef.current = markerWidth;
        sideMarginRef.current = sideMargin;
        brushColorRef.current = brushColor;
        rulerColorRef.current = rulerColor;
        markerColorRef.current = markerColor;
        textColorRef.current = textColor;
        tableColorRef.current = tableColor;
        fillColorRef.current = fillColor;
        cutShapeRef.current = cutShape;
        canvasSizeRef.current = canvasSize;
        currPageIndexRef.current = currPageIndex;
        currentFileRef.current = currentFile;
        moveCanvasRef.current = moveCanvas;
        zoomRef.current = zoom;
        keyboardHeightRef.current = keyboardHeight;
        eraseModeRef.current = eraseMode;

        updateCurrentEditedElements();
    }, [mode, fontSize, textAlignment, textFont, textBold, textItalic, textUnderline, strokeWidth, rulerStrokeWidth, markerWidth, sideMargin,
        brushColor, rulerColor, markerColor, textColor, tableColor, fillColor, cutShape, canvasSize,
        currPageIndex, currentFile, moveCanvas, zoom, keyboardHeight, eraseMode]);

    // Reset font to default if current font is not compatible with keyboard language
    useEffect(() => {
        if (textFont === undefined) return; // default font supports all languages
        const fontInfo = AVAILABLE_FONTS.find(af => af.name === textFont);
        if (fontInfo && !fontInfo.supportedLanguages.includes(kbLanguage)) {
            setTextFont(undefined);
        }
    }, [kbLanguage]);

    useEffect(() => {
        currentEditedRef.current = currentEdited;
    }, [currentEdited])

    useEffect(() => {
        pageHeightAdditionRef.current = pageHeightAddition;
        calcCanvasRatio(currentFileRef.current);
    }, [toolbarHeight, pageHeightAddition])

    useEffect(() => {
        originalBgImageHeightRef.current = originalBgImageHeight;
    }, [originalBgImageHeight])

    // useLayoutEffect: Handles UI changes when sharing - loads page and triggers render
    useLayoutEffect(() => {
        if (sharingPageIndex < 0) return;

        const loadPageForSharing = async () => {
            try {
                //trace("Loading page for sharing:", sharingPageIndex);

                // Load the page - this will update all UI state
                await loadPage(pageRef.current, sharingPageIndex);

                // Signal that layout is complete and ready to capture
                setReadyToCapture(true);
            } catch (e) {
                //console.log("Failed to load page for sharing", e);
                setSharingPageIndex(-1);
                setShareProgress(-1);
            }
        };

        loadPageForSharing();
    }, [sharingPageIndex]);

    // useEffect: Responds to readyToCapture trigger - performs canvas capture
    useEffect(() => {
        if (!readyToCapture || sharingPageIndex < 0) return;

        const captureCanvas = async () => {
            try {
                //trace("Capturing canvas for page:", sharingPageIndex);

                // Capture the canvas
                const uri = await canvasRef.current?.toExport();
                sharingDataUrlsRef.current.push({
                    uri,
                    size: canvasSizeRef.current,
                    ratio: ratioRef.current,
                    originalPageHeight: originalBgImageHeightRef.current,
                });

                // Reset capture trigger
                setReadyToCapture(false);

                const nextPageIndex = sharingPageIndex + 1;

                if (nextPageIndex < pageRef.current.count) {
                    // More pages to process - trigger next page load
                    setShareProgressPage(nextPageIndex + 1);
                    setShareProgress(nextPageIndex / pageRef.current.count);
                    setSharingPageIndex(nextPageIndex);
                } else {
                    // All pages captured - finalize share
                    //trace("All pages captured, finalizing share");
                    if (sharingMode === 'pdf') {
                        await finalizePDFShare(sharingNameRef.current, sharingDataUrlsRef.current);
                    } else if (sharingMode === 'print') {
                        await finalizePrint(sharingNameRef.current, sharingDataUrlsRef.current);
                    } else {
                        await finalizeImagesShare(sharingNameRef.current, sharingDataUrlsRef.current);
                    }

                    // Reset sharing state
                    setSharingPageIndex(-1);
                    setShareProgress(-1);
                    setSharingMode('pdf');
                    sharingDataUrlsRef.current = [];
                    sharingNameRef.current = '';
                }
            } catch (e) {
                //console.log("Canvas capture failed", e);
                setSharingPageIndex(-1);
                setShareProgress(-1);
                sharingDataUrlsRef.current = [];
            }
        };

        captureCanvas();
    }, [readyToCapture]);

    const { showMessageBox } = useMessageBox();

    const availableheight = () => windowSizeRef.current.height - toolbarHeightRef.current - dimensions.toolbarMargin * 2 - headerHeight - insets.top - insets.bottom;

    async function calcCanvasRatio(imgPath: string) {
        // several can run at once (the window, the toolbar's height and the page change together), and
        // each waits for the image's size: only the latest one's result is applied
        const seq = ++calcCanvasSeqRef.current;
        const res = await calcRatio(imgPath, dimensions.minSideMargin,
            {
                width: windowSizeRef.current.width,
                height: availableheight()
            }, pageHeightAdditionRef.current);
        if (seq !== calcCanvasSeqRef.current) return;

        setCanvasSize(res.actualSize);
        canvasSizeRef.current = res.actualSize;
        setSideMargin(res.actualSideMargin);
        const newCanvasTop = headerHeight + insets.top + toolbarHeightRef.current + dimensions.toolbarMargin;
        canvasTopRef.current = newCanvasTop;
        setCanvasTop(newCanvasTop);
        setRatio(res.ratio);
        ratioRef.current = res.ratio;

        // Store the original background image height (without pageHeightAddition)
        setOriginalBgImageHeight(res.originalImageHeight);

        // Only auto-scroll if the current scroll position would leave empty space at bottom
        // (e.g., after undo shortened the page, or page expanded)
        const currentBottomY = (res.actualSize.height / ratioRef.current) + moveCanvasRef.current.y;
        const availableSpace = availableheight() / ratioRef.current;

        if (currentBottomY < availableSpace - keyboardHeightRef.current) {
            // Page bottom is too high - adjust scroll to align bottom with bottom of screen
            const newY = -(res.actualSize.height / ratioRef.current - availableSpace - keyboardHeightRef.current);
            //trace("Auto-scrolling to prevent empty space at bottom:", newY, "currentBottomY:", currentBottomY, "availableSpace:", availableSpace);
            handleMoveCanvas({ x: moveCanvasRef.current.x, y: newY });
        }
    }

    async function loadPage(newPage: any, index: number) {
        discardPendingCut(); // a selection does not survive leaving the page
        const newCurrentFile = newPage.getPage(index);
        currentFileRef.current = newCurrentFile; // (a page size calculation started meanwhile uses it)
        setCurrentFile(newCurrentFile);
        setCurrPageIndex(index);
        setZoom(1);
        setMoveCanvas({ x: 0, y: 0 });

        //trace("EditPhoto CurrentFile: ", newCurrentFile);
        if (newPage.count > 0) {
            setNavParam(navigation, 'pageTitleAddition', pageTitleAddition(newPage.count, index));
        }

        pageRef.current = newPage;
        activePieceIdRef.current = undefined;
        metaDataUri.current = newCurrentFile + ".json";
        queue2state(true)
        await calcCanvasRatio(newCurrentFile);

        await loadMetadata(ratioRef.current, canvasSizeRef.current);

        queue2state(true)

        // Now calculate canvas ratio with the correct page height
        //await calcCanvasRatio(newCurrentFile);
    }
    //trace("win-size", windowSize)



    useEffect(() => {
        setNavParam(navigation, 'onMoreMenu', () => {
            analyticEvent(LocalAnalyticEvent.context_menu_opened, { screen: 'editor' });
            setOpenContextMenu(true);
        });
        const keyboardDidShowListener = Keyboard.addListener('keyboardDidShow', _keyboardDidShow);
        const keyboardDidHideListener = Keyboard.addListener('keyboardDidHide', _keyboardDidHide);



        loadPage(page, (pageIndex != undefined && pageIndex > 0 ? pageIndex : 0)).then(() => {
            if (share) {
                doShareAsPDF(page.name);
            } else if (shareAsImages) {
                doShareAsImages(page.name);
            }
        })

        return () => {
            // Cleanup
            saveText();
            keyboardDidShowListener.remove();
            keyboardDidHideListener.remove();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function _keyboardDidShow(e: any) {
        const newKbHeight = e.endCoordinates.height - dimensions.toolbarMargin

        setKeyboardHeight(newKbHeight);
        keyboardHeightRef.current = newKbHeight;


        let kbTop = (e.endCoordinates.screenY - (canvasTopRef.current));


        // Ignore bogus keyboard geometry (e.g. custom keyboard reporting
        // an oversized initial height where screenY goes negative)
        if (e.endCoordinates.screenY <= 0) {
            return;
        }

        setKeyboardTop(kbTop)
        keyboardTopRef.current = kbTop
        verifyCurrentEditTextIsVisible()

    }
    function _keyboardDidHide() {
        setKeyboardHeight(0);
        keyboardHeightRef.current = 0;

        setKeyboardTop(0)
        keyboardTopRef.current = 0
    }

    // Speech/dictation floating buttons: track recording & speaking state
    const speakDictateEnabled = getSetting(KB_SPEAK_DICTATE.name, KB_SPEAK_DICTATE.yes) === KB_SPEAK_DICTATE.yes;
    const speakDictateFloating = getSetting(SPEAK_DICTATE_MODE.name, SPEAK_DICTATE_MODE.floating) === SPEAK_DICTATE_MODE.floating;

    useEffect(() => {
        if (!speechTranscriptionEmitter) return;

        const recStartSub = speechTranscriptionEmitter.addListener('onTranscriptionStart', () => setIsRecording(true));
        const recEndSub = speechTranscriptionEmitter.addListener('onTranscriptionEnd', () => setIsRecording(false));
        const recErrSub = speechTranscriptionEmitter.addListener('onTranscriptionError', (event: { code?: string; lang?: string; details?: string; message?: string }) => {
            setIsRecording(false);
            const code = event?.code;
            const codeToKey: { [k: string]: string } = {
                LANG_NOT_SUPPORTED: 'DictationLangNotSupported',
                RECOGNIZER_UNAVAILABLE: 'DictationRecognizerUnavailable',
                NO_SPEECH_DETECTED: 'DictationNoSpeech',
                NETWORK_REQUIRED: 'DictationNetworkRequired',
                RECOGNITION_FAILED: 'DictationRecognitionFailed',
                MIC_NOT_READY: 'DictationMicNotReady',
                AUDIO_SESSION_ERROR: 'DictationAudioSessionError',
                ENGINE_ERROR: 'DictationEngineError',
                MIC_PERMISSION_DENIED: 'DictationMicPermissionDenied',
                SPEECH_PERMISSION_DENIED: 'DictationSpeechPermissionDenied',
                SPEECH_RESTRICTED: 'DictationSpeechRestricted',
                SPEECH_PERMISSION_NOT_DETERMINED: 'DictationPermissionNotDetermined',
                SPEECH_PERMISSION_UNKNOWN: 'DictationRecognitionFailed',
                PERMISSION_DENIED: 'DictationSpeechPermissionDenied',
            };
            const key = code ? codeToKey[code] : undefined;
            const msg = key ? translate(key) : (event?.message || translate('DictationRecognitionFailed'));
            // NO_SPEECH_DETECTED is benign — silenced to avoid noisy popup on idle stop
            if (code !== 'NO_SPEECH_DETECTED') {
                Alert.alert(translate('DictationFailedTitle'), msg);
            }
        });
        const speakStartSub = speechTranscriptionEmitter.addListener('onSpeakingStart', () => setIsSpeaking(true));
        const speakEndSub = speechTranscriptionEmitter.addListener('onSpeakingEnd', () => setIsSpeaking(false));

        return () => {
            recStartSub.remove();
            recEndSub.remove();
            recErrSub.remove();
            speakStartSub.remove();
            speakEndSub.remove();
        };
    }, []);

    const handleMicPress = useCallback(async () => {
        if (!SpeechTranscription) return;
        if (isSpeaking) SpeechTranscription.stopSpeaking();
        if (isRecording) {
            SpeechTranscription.stopTranscription();
        } else {
            if (Platform.OS === 'android') {
                const granted = await PermissionsAndroid.request(
                    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
                );
                if (granted !== PermissionsAndroid.RESULTS.GRANTED) return;
            }
            SpeechTranscription.setLanguage(kbLanguage);
            SpeechTranscription.startTranscription().catch((err: any) => {
                console.warn('startTranscription failed:', err);
            });
        }
    }, [isRecording, isSpeaking, kbLanguage]);

    const handleSpeakPress = useCallback(() => {
        if (!SpeechTranscription) return;
        if (isRecording) SpeechTranscription.stopTranscription();
        if (isSpeaking) {
            SpeechTranscription.stopSpeaking();
        } else {
            const textElem = currentEditedRef.current.textId
                ? textsRef.current.find(t => t.id === currentEditedRef.current.textId)
                : undefined;
            if (textElem?.text?.length) {
                SpeechTranscription.startSpeaking(textElem.text, kbLanguage);
            }
        }
    }, [isSpeaking, isRecording, kbLanguage]);

    // scrolls the page up so that a point of it (in page units) shows above the keyboard
    function keepBottomAboveKeyboard(bottom: number) {
        if (keyboardTopRef.current == 0 || isDraggingElementRef.current) return;
        const scale = ratioRef.current * zoomRef.current;
        const requiredY = keyboardTopRef.current / scale - bottom - 3;
        if (requiredY < moveCanvasRef.current.y - 0.5) {
            handleMoveCanvas({ x: moveCanvasRef.current.x, y: requiredY });
        }
    }

    function verifyCurrentEditTextIsVisible() {
        if (keyboardTopRef.current == 0) return;
        if (isDraggingElementRef.current) return;
        // check if a text box in edit:
        const textElem = currentEditedRef.current.textId ? textsRef.current.find(t => t.id == currentEditedRef.current.textId) : undefined;
        if (textElem) {

            const elemHeight = (textElem.tempTop2CursorHeight ?? 20);
            // Element bottom in unscrolled canvas coordinates
            let elemCanvasBottom = textElem.y + elemHeight;
            if (textElem.tableId) {
                const table = tablesRef.current.find(t => t.id == textElem.tableId);
                if (table) {
                    const horizontalLines = calcEffectiveHorizontalLines(table, canvasSizeRef.current.height / ratioRef.current, textsRef.current);
                    elemCanvasBottom = horizontalLines[textElem.y] + elemHeight;
                }
            }

            // The scroll offset needed so that elemCanvasBottom lands exactly at kbTop:
            //   (elemCanvasBottom + scrollY) * ratio * zoom = kbTop
            //   scrollY = kbTop / (ratio * zoom) - elemCanvasBottom
            const scale = ratioRef.current * zoomRef.current;
            const requiredY = keyboardTopRef.current / scale - elemCanvasBottom - 3;

            // Current effective scroll (what's rendered or what we already requested)
            const currentY = moveCanvasRef.current.y;

            // Only scroll down if cursor is behind the keyboard
            if (requiredY < currentY) {
                handleMoveCanvas({ x: moveCanvasRef.current.x, y: requiredY });
            }
        }
    }

    async function loadMetadata(ratio: number, canvasSize: ImageSize) {
        queue.current.clear();
        const value = await FileSystem.main.loadFile(metaDataUri.current).catch(e => {/**left blank, as expetced */ }) || "[]";
        const sketchState = JSON.parse(value);
        let elements: any[];
        if (Array.isArray(sketchState)) {
            elements = migrateMetadata(sketchState, canvasSize, ratio)
        } else {
            //if (sketchState.version == "2.0") {
            elements = sketchState.elements;
            //} 
        }
        for (let i = 0; i < elements.length; i++) {
            queue.current.add(elements[i]);
        }
        //trace("load metadata - end", new Date().toISOString());
    }

    const save = async () => {
        // a selection not yet acted on is not a change
        let elements = queue.current.getAll().filter(e => !pendingCutRef.current || e.elem?.id !== pendingCutRef.current.cutId);
        const content = JSON.stringify({
            version: "2.0",
            elements: elements
        }, undefined, " ");
        await FileSystem.main.writeFile(metaDataUri.current, content)
            .catch((e) => Alert.alert("File Save Failed" + e))

        //  Save thumbnail
        if (currPageIndexRef.current === 0) {
            await canvasRef.current?.toThumbnail()
                .then((uri: string) => {
                    // do not block for saving the thumbnail
                    setTimeout(() => FileSystem.main.saveThumbnail(uri, pageRef.current));
                }).catch((e: any) => {/*trace("error save thumbnail", e)*/});
        }
    }

    const doShareAsPDF = async (name: string) => {
        await saveText(); // exporting reloads each page from its file: a text still being edited must be in it
        setShareProgress(0);
        setShareProgressPage(1);

        analyticEvent(LocalAnalyticEvent.worksheet_exported_pdf);

        // Initialize sharing orchestration
        sharingNameRef.current = name;
        sharingDataUrlsRef.current = [];
        setSharingMode('pdf');

        // Trigger useLayoutEffect to load first page
        setSharingPageIndex(0);
    }

    // Opens the system print dialog for the whole worksheet (the pages to print are chosen there)
    const doPrint = async () => {
        if (shareProgress >= 0) return; // already exporting
        setShareProgress(0);
        setShareProgressPage(1);
        await saveText(); // (see doShareAsPDF)

        analyticEvent(LocalAnalyticEvent.worksheet_printed);

        printFromRef.current = { page: currPageIndexRef.current, mode: modeRef.current };
        sharingNameRef.current = pageRef.current.name;
        sharingDataUrlsRef.current = [];
        setSharingMode('print');
        setSharingPageIndex(0);
    }

    const doShareAsImages = async (name: string) => {
        await saveText(); // (see doShareAsPDF)
        setShareProgress(0);
        setShareProgressPage(1);

        analyticEvent(LocalAnalyticEvent.worksheet_exported_jpg);

        // Initialize sharing orchestration
        sharingDataUrlsRef.current = [];
        sharingNameRef.current = name;
        setSharingMode('images');

        // Trigger useLayoutEffect to load first page
        setSharingPageIndex(0);
    }

    const doShareAsWorksheet = async () => {
        await saveText();
        if (!pageRef.current) return;

        setBusy(true);
        analyticEvent(LocalAnalyticEvent.worksheet_exported);

        FileSystem.main
            .exportWorksheetForShare(pageRef.current)
            .then(sheetArchivePath => {
                //trace('share worksheet file', sheetArchivePath);
                const shareOptions = {
                    title: translate('ShareWithTitle'),
                    subject: translate('ShareEmailSubject'),
                    urls: [sheetArchivePath],
                };

                Share.open(shareOptions)
                    .then(() => {
                        Alert.alert(translate('ShareSuccessful'));
                    })
                    .catch(err => {
                        if (err && err.message !== 'User did not share') {
                            Alert.alert(translate('ActionCancelled'));
                        }
                    });
            })
            .finally(() => {
                setBusy(false);
            });
    }

    const finalizeImagesShare = async (name: string, dataUrls: any[]) => {
        try {
            //avoid reshare again
            setNavParam(navigation, 'share', false);

            //trace("about to share images", dataUrls.length);

            // Convert base64 images to file URIs
            const imageFiles: string[] = [];
            for (let i = 0; i < dataUrls.length; i++) {
                const base64Data = dataUrls[i].uri.replace(/^data:image\/\w+;base64,/, '');
                const fileName = `${toShareFileName(name)}_${i + 1}.jpg`;
                const filePath = `${FileSystem.main.basePath}/../${fileName}`;

                await RNFS.writeFile(filePath, base64Data, 'base64');
                let fileUri = await FileSystem.filePathToContentUri(filePath);
                imageFiles.push(fileUri);
            }

            if (imageFiles.length > 0) {
                // Define share options
                const shareOptions = {
                    title: translate("ShareWithTitle"),
                    subject: translate("ShareEmailSubject"),
                    urls: imageFiles,
                };

                const successFunc = () => {
                    Alert.alert(translate("ShareSuccessful"));
                    // Clean up temporary files
                    imageFiles.forEach(uri => {
                        const path = uri.replace('file://', '');
                        RNFS.unlink(path).catch(() => { });
                    });
                };

                const failureFunc = (err: any) => {
                    // Clean up temporary files
                    imageFiles.forEach(uri => {
                        const path = uri.replace('file://', '');
                        RNFS.unlink(path).catch(() => { });
                    });

                    if (err && err.message !== 'User did not share') {
                        Alert.alert(translate("ActionCancelled"));
                    }
                };

                // Share the images
                Share.open(shareOptions).then(successFunc).catch(failureFunc);
            } else {
                Alert.alert("Failed to generate images for sharing.");
            }
        } catch (e) {
            //console.log("Share finalization failed", e);
            Alert.alert("Failed to generate images for sharing.");
        } finally {
            navigation.goBack();
        }
    }

    const finalizePrint = async (name: string, dataUrls: any[]) => {
        try {
            const pdfPath = await generatePDF(toShareFileName(name), dataUrls) as string;
            await loadPage(pageRef.current, printFromRef.current.page);
            setMode(printFromRef.current.mode);
            // not awaited: the dialog stays open as long as the user likes
            NativeModules.Printing.printPDF(pdfPath, name)
                .catch((e: any) => Alert.alert(translate("BtnPrint"), e.message));
        } catch (e: any) {
            Alert.alert(translate("BtnPrint"), e.message);
        }
    }

    const finalizePDFShare = async (name: string, dataUrls: any[]) => {
        try {
            //avoid reshare again
            setNavParam(navigation, 'share', false);

            // Always create PDF file
            const pdfPath = await generatePDF(toShareFileName(name), dataUrls);
            const shareUrl = "file://" + pdfPath;

            //trace("about to share", shareUrl);

            if (shareUrl) {
                // Define share options
                const shareOptions = {
                    title: translate("ShareWithTitle"),
                    subject: translate("ShareEmailSubject"),
                    url: shareUrl,
                    type: 'application/pdf',
                };

                const successFunc = () => Alert.alert(translate("ShareSuccessful"));
                const failureFunc = (err: any) => {
                    if (err && err.message == 'User did not share') {
                        Alert.alert(translate("ActionCancelled"));
                    } else {
                        Alert.alert("Error", err.message);
                    }
                };

                const doNotShow = getSetting("DoNotShowPDFAlert", false);

                if (!doNotShow) {
                    showMessageBox(translate("ExportPDFWithAudioTitle"), translate("ExportPDFWithAudioWarning"),
                        [
                            {
                                text: translate("Yes"), onPress: (doNotShow) => {
                                    if (doNotShow) {
                                        Settings.set({ "DoNotShowPDFAlert": true });
                                    }
                                    Share.open(shareOptions).then(successFunc).catch(failureFunc);
                                },
                                style: "default"
                            },
                            {
                                text: translate("BtnCancel"), onPress: () => {
                                    //do nothing
                                },
                                style: 'cancel'
                            }
                        ], true);
                    return;
                }

                // Share the PDF
                Share.open(shareOptions).then(successFunc).catch(failureFunc);
            } else {
                Alert.alert("Failed to generate PDF for sharing.");
            }
        } catch (e) {
            Alert.alert("Failed to generate PDF for sharing.");
        } finally {
            navigation.goBack();
        }
    }


    const queue2state = (updateToolsState?: boolean) => {
        let q = queue.current.getAll();

        // Update lock state
        setHasLock(queue.current.hasLock());

        //console.log("Queue:", q.map(elem=>`${elem.type}: ${elem.elem.from+","+elem.elem.to}\n`))

        const {
            texts: _texts,
            images: _images,
            tables: _tables,
            paths: _paths,
            rulers: _rulers,
            audio: _audio,
            overlays: _overlays,
            fontSize: fontSize,
            fontName: fontName,
            textAlignment: textAlignment,
            textBold: textBold,
            textItalic: textItalic,
            textUnderline: textUnderline,
            strokeWidth: strokeWidth,
            markerStrokeWidth: markerStrokeWidth,
            markerColor: markerColor,
            brushColor: brushColor,
            rulerColor: rulerColor,
            rulerStrokeWidth: rulerStrokeWidth,
            textColor: textColor,
            latestMode: latestMode,
            pageHeightAddition: _pageHeightAddition,
            background: _background,
        } = replayPageQueue(q, FileSystem.main.getAttachmentBase(pageRef.current, currPageIndexRef.current));

        pathsRef.current = _paths;
        textsRef.current = _texts;
        linesRef.current = _rulers;
        imagesRef.current = _images;
        tablesRef.current = _tables;
        audiosRef.current = _audio;
        overlaysRef.current = _overlays;
        backgroundRef.current = _background;
        setPageHeightAddition(_pageHeightAddition);
        setPaths(_paths);
        setTexts(_texts);
        setLines(_rulers);
        setImages(_images);
        setTables(_tables);
        setAudios(_audio);
        setOverlays(_overlays);
        setBackground(_background);

        if (updateToolsState) {
            if (fontSize != undefined) setFontSize(fontSize * ratioRef.current);
            setTextFont(fontName);
            if (textAlignment != undefined) setTextAlignment(textAlignment);
            if (textBold != undefined) setTextBold(textBold);
            if (textItalic != undefined) setTextItalic(textItalic);
            if (textUnderline != undefined) setTextUnderline(textUnderline);
            if (strokeWidth != undefined) setStrokeWidth(strokeWidth);
            if (markerStrokeWidth != undefined) setMarkerWidth(markerStrokeWidth);
            if (markerColor != undefined) setMarkerColor(markerColor);
            if (brushColor != undefined) setBrushColor(brushColor);
            if (rulerColor != undefined) setRulerColor(rulerColor);
            if (rulerStrokeWidth != undefined) setRulerStrokeWidth(rulerStrokeWidth);
            if (textColor != undefined) setTextColor(textColor);
            if (latestMode != undefined) {
                setMode(latestMode);
                if ([EditModes.Audio, EditModes.Image, EditModes.Ruler, EditModes.Table, EditModes.Marker].includes(latestMode)) {
                    // expand the ext menu:
                    toolbarRef.current?.openExtMenu();
                }
            }
        }
    }

    async function beforeModeChange() {
        await saveText();
        deselectPiece();
        //trace("curr mode", modeRef.current)
        if (modeRef.current == EditModes.Text && zoomRef.current == 1) {
            setMoveCanvas({ x: 0, y: 0 });
        }
        if (modeRef.current == EditModes.Audio) {
            const audioElem = audiosRef.current.find(au => au.editMode)
            if (audioElem) {
                audiosRef.current = audiosRef.current.filter(au => !au.editMode);
                setAudios([...audiosRef.current]);
            }
        }
    }

    // -------------------------------------------------------------------------
    //                          SKETCH HANDLERS
    // -------------------------------------------------------------------------
    function handleSketchStart(p: SketchPoint) {
        //console.log("Sketch Start", modeRef.current, p);
        if (modeRef.current === EditModes.Marker || modeRef.current === EditModes.Brush) {
            let color = isMarkerMode() ? markerColorRef.current + MARKER_TRANSPARENCY_CONSTANT : brushColorRef.current;
            let strokeWidth = isMarkerMode() ? markerWidthRef.current : strokeWidthRef.current;
            if (eraseModeRef.current) {
                color = '#00000000';
                strokeWidth = (strokeWidth * 3 < 15 ? 15 : strokeWidth * 3)
            }
            //trace("selected stroke width", strokeWidth)
            const newPath: SketchPath = {
                id: getId("S"),
                points: [p],
                color,
                strokeWidth,
                isMarker: isMarkerMode(),
            };

            pathsRef.current.push(newPath);
            setPaths([...pathsRef.current]);

        } else if (modeRef.current === EditModes.Ruler) {
            const newLine: SketchLine = {
                id: getId("L"),
                from: p,
                to: p,
                color: rulerColorRef.current,
                strokeWidth: rulerStrokeWidthRef.current,
            };
            linesRef.current.push(newLine);
            setLines([...linesRef.current]);
            updateCurrentEdited({ lineId: newLine.id });

        } else if (modeRef.current === EditModes.Cut) {
            deselectPiece();
            selectionStartRef.current = p;
            if (cutShapeRef.current === "lasso") {
                selectionLassoRef.current = [p];
                setSelectionLasso(selectionLassoRef.current);
            } else {
                selectionRectRef.current = { x: p[0], y: p[1], width: 0, height: 0 };
                setSelectionRect(selectionRectRef.current);
            }
        } else if (modeRef.current === EditModes.Text) {
            //trace("sketch start text")

        }
    }

    function handleSketchStep(p: SketchPoint) {
        // if (isBrushMode() || isMarkerMode()) {
        //     const lastPath = arrLast(pathsRef.current);
        //     if (lastPath) {
        //         lastPath.points.push(p);
        //         setPaths([...pathsRef.current]);
        //         trace("Sketch Step", pathsRef.current.map(p => p.id), lastPath.color);
        //     }
        // } else 
        if (isRulerMode()) {
            const lastLine = arrLast(linesRef.current);
            if (lastLine) {
                lastLine.to = p;
                setLines([...linesRef.current]);
            }
        } else if (modeRef.current === EditModes.Cut && selectionStartRef.current) {
            const [sx, sy] = selectionStartRef.current;
            const maxX = canvasSizeRef.current.width / ratioRef.current;
            const maxY = canvasSizeRef.current.height / ratioRef.current;
            const x = Math.min(Math.max(p[0], 0), maxX);
            const y = Math.min(Math.max(p[1], 0), maxY);
            if (selectionLassoRef.current) {
                const last = arrLast(selectionLassoRef.current)!;
                // skip points too close to the previous one
                if (Math.hypot(x - last[0], y - last[1]) * ratioRef.current >= 3) {
                    selectionLassoRef.current = [...selectionLassoRef.current, [x, y]];
                    setSelectionLasso(selectionLassoRef.current);
                }
            } else {
                selectionRectRef.current = { x: Math.min(sx, x), y: Math.min(sy, y), width: Math.abs(x - sx), height: Math.abs(y - sy) };
                setSelectionRect(selectionRectRef.current);
            }
        } else if (isTextMode()) {

            if (!dragToMoveCanvasRef.current) {
                dragToMoveCanvasRef.current = {
                    initialOffset: { ...moveCanvasRef.current },
                    initialPt: p
                }
            }

            // When zoomed, allow both horizontal and vertical drag
            // When not zoomed, only allow vertical drag
            const dx = zoomRef.current > 1 ? (p[0] - dragToMoveCanvasRef.current.initialPt[0]) / ratioRef.current : 0;
            const dy = (p[1] - dragToMoveCanvasRef.current.initialPt[1]) / ratioRef.current;

            handleMoveCanvas({
                x: dragToMoveCanvasRef.current.initialOffset.x + dx,
                y: dragToMoveCanvasRef.current.initialOffset.y + dy
            });
            //trace("text sketch step", p)

        }
    }

    function handleSketchEnd(commands?: PathCommand[]) {
        if (isBrushMode() || isMarkerMode()) {
            //trace("Sketch End, elem being saved")
            let color = isMarkerMode() ? markerColorRef.current + MARKER_TRANSPARENCY_CONSTANT : brushColorRef.current;
            let strokeWidth = isMarkerMode() ? markerWidthRef.current : strokeWidthRef.current;
            if (eraseModeRef.current) {
                color = '#00000000';
                strokeWidth = Math.max(15, strokeWidth * 3)
            }
            if (commands) {
                // a stroke drawn across pieces is divided between them, like the paper under it - one undo
                const parts = splitStrokeByPieces(commands, imagesRef.current);
                const newPaths: SketchPath[] = parts.map(part => ({
                    id: getId("S"),
                    points: part.points,
                    color,
                    strokeWidth,
                    isMarker: isMarkerMode(),
                    ...(part.pieceId ? { pieceId: part.pieceId } : {}),
                }));

                pathsRef.current.push(...newPaths);
                setPaths([...pathsRef.current]);

                queue.current.pushMany(newPaths.map(elem => ({ elem, type: 'path' })));

                // Track drawing
                analyticEvent(eraseModeRef.current ? LocalAnalyticEvent.eraser_used :
                    (isMarkerMode() ? LocalAnalyticEvent.marker_used : LocalAnalyticEvent.brush_used), {
                    stroke_width: categorizeCount(strokeWidth)
                });
            }
        } else if (isRulerMode()) {
            const elem = arrLast(linesRef.current);
            if (!elem) return;
            queue.current.pushLine(elem);

            analyticEvent(LocalAnalyticEvent.ruler_used, {
                stroke_width: categorizeCount(elem.strokeWidth)
            });
        } else if (modeRef.current === EditModes.Cut) {
            const rect = selectionRectRef.current;
            const lasso = selectionLassoRef.current;
            selectionStartRef.current = undefined;
            selectionRectRef.current = undefined;
            selectionLassoRef.current = undefined;
            setSelectionRect(undefined);
            setSelectionLasso(undefined);
            if (rect) {
                performCut(rect);
            } else if (lasso && lasso.length > 2) {
                const xs = lasso.map(pt => pt[0]), ys = lasso.map(pt => pt[1]);
                const x = Math.min(...xs), y = Math.min(...ys);
                performCut({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, lasso);
            }
            return;
        } else if (isTextMode()) {
            //trace("text sketch release")
            dragToMoveCanvasRef.current = undefined;
            return;
        }


        save();
        queue2state();
    }

    // -------------------------------------------------------------------------
    //                          FILL / CUT
    // -------------------------------------------------------------------------
    function pageSnapshot(): PageSnapshot {
        const normHeight = canvasSizeRef.current.height / ratioRef.current;
        return {
            bgUri: currentFileRef.current,
            hasPhotoBg: backgroundRef.current === undefined,
            canvasWidth: canvasSizeRef.current.width,
            canvasHeight: canvasSizeRef.current.height,
            bgHeight: originalBgImageHeightRef.current > 0 ? originalBgImageHeightRef.current : canvasSizeRef.current.height,
            ratio: ratioRef.current,
            paths: pathsRef.current,
            overlays: overlaysRef.current,
            lines: linesRef.current,
            tables: tablesRef.current.map(t => ({
                ...t, horizontalLines: calcEffectiveHorizontalLines(t, normHeight, textsRef.current),
            })),
            images: imagesRef.current,
        };
    }

    // a short message that goes away by itself
    function showToast(message: string) {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast(message);
        toastTimerRef.current = setTimeout(() => setToast(undefined), 2500);
    }
    useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

    async function withRasterBusy(action: () => Promise<void>) {
        if (rasterBusyRef.current) return;
        rasterBusyRef.current = true;
        setRasterBusy(true);
        // let the busy indicator (still hidden) render before the (synchronous) raster work
        await wait(10);
        try {
            await action();
        } catch (e) {
            //trace("raster operation failed", e)
        } finally {
            rasterBusyRef.current = false;
            setRasterBusy(false);
        }
    }

    // what is being edited/selected: the ref (read by handlers) and the state (rendered) together
    function updateCurrentEdited(patch: Partial<CurrentEdited>) {
        currentEditedRef.current = { ...currentEditedRef.current, ...patch };
        setCurrentEdited(currentEditedRef.current);
    }

    function selectPiece(id: string) {
        // selecting another piece drops a selection that was not acted on
        if (pendingCutRef.current && pendingCutRef.current.pieceId !== id) discardPendingCut();
        activePieceIdRef.current = id;
        updateCurrentEdited({ imageId: id, selectedTextId: undefined });
    }

    // Drops a selection that was not acted on: the page is as before
    function discardPendingCut(removeFile = true) {
        const pending = pendingCutRef.current;
        if (!pending) return;
        pendingCutRef.current = undefined;
        if (queue.current.discardLast(pending.cutId, removeFile)) {
            queue2state();
        }
    }

    // Acting on the selection (move/delete) keeps its cut; the action is undone together with it
    function commitPendingCut(pieceId: string) {
        if (pendingCutRef.current?.pieceId !== pieceId) return false;
        pendingCutRef.current = undefined;
        return true;
    }

    // with the select tool, a text can be selected (not edited) and moved
    function selectTextToMove(id: string) {
        deselectPiece();
        updateCurrentEdited({ selectedTextId: id });
    }

    function deselectPiece() {
        if (pendingCutRef.current && pendingCutRef.current.pieceId === activePieceIdRef.current) {
            discardPendingCut();
        }
        if (!activePieceIdRef.current && !currentEditedRef.current.selectedTextId) return;
        activePieceIdRef.current = undefined;
        updateCurrentEdited({ imageId: undefined, selectedTextId: undefined });
    }

    // the paper piece new ink/text/paint at a point belongs to, if any
    const pieceAt = (p: SketchPoint) => topPieceAt(imagesRef.current, p[0], p[1])?.id;
    // a text belongs to the paper it lies on (null: the page) - moving it off a piece takes it off
    const textOwner = (t: SketchText) => t.tableId ? null : (pieceAt(textCenter(t)) ?? null);

    // e2e tests read the page's content from this (see the editor-state view)
    function editorStateLabel() {
        return [
            `strokes:${paths.filter(p => !isEraserPath(p)).length}`, `erasers:${paths.filter(isEraserPath).length}`, `texts:${texts.filter(t => t.text?.length).length}`,
            `styled:${texts.filter(t => t.spans?.length).length}`, `lines:${lines.length}`,
            `tables:${tables.length}`, `images:${images.length}`, `audio:${audios.filter(a => a.file).length}`,
            `fills:${overlays.filter(o => o.kind === "fill").length}`, `fillcolor:${fillColorRef.current}`,
            // each piece's size, in page units: a move must keep it
            `sizes:${images.map(i => `${Math.round(i.width)}x${Math.round(i.height)}`).join(",")}`,
            `at:${images.map(i => `${Math.round(i.x)}x${Math.round(i.y)}`).join(",")}`,
            `undo:${queue.current.canUndo() ? 1 : 0}`, `redo:${queue.current.canRedo() ? 1 : 0}`,
            `mode:${mode}`, `page:${currPageIndexRef.current + 1}/${pageRef.current?.count || 1}`, `canvas:${Math.round(canvasSize.width)}x${Math.round(canvasSize.height)}`,
            `pts:${paths.filter(p => !isEraserPath(p)).map(p => p.points.length).join(",")}`,
        ].join(" ");
    }

    function performFill(p: SketchPoint) {
        return withRasterBusy(async () => {
            const pieceId = pieceAt(p);
            // one part per paper the area spreads over (it continues across the edges of cut pieces)
            const parts = await computeFill(pageSnapshot(), p, fillColorRef.current, PixelRatio.get(), pieceId);
            if (!parts) { // not an enclosed shape
                showToast(translate("FillNoClosedArea"));
                return;
            }
            // one undo step for all parts
            parts.forEach((part, i) => queue.current.pushFill({ id: getId("F"), ...part }, i > 0));
            queue2state();
            save();
            analyticEvent(LocalAnalyticEvent.fill_used);
        });
    }

    // Cuts the base paper: the paper inside becomes a piece (an image), and the annotations
    // inside go with it - strokes crossing the edge are split. One queue entry, one undo.
    function performCut(rect: NormRect, lasso?: SketchPoint[]) {
        // ignore tiny selections (accidental drags)
        if (rect.width * ratioRef.current < 15 || rect.height * ratioRef.current < 15) return;
        return withRasterBusy(async () => {
            const polygon = cutPolygon(rect, lasso);
            const plan = planCut(polygon, pathsRef.current, textsRef.current, imagesRef.current, getId);
            const paper = await capturePiece(pageSnapshot(), rect, PixelRatio.get(), lasso);
            if (!paper || (!paper.hasContent && cutPlanIsEmpty(plan))) return; // nothing to cut
            const tmpFile = `${RNFS.TemporaryDirectoryPath}/cut-${Date.now()}.${paper.ext}`;
            await RNFS.writeFile(tmpFile, paper.base64, 'base64');
            const file = await FileSystem.main.attachedFileToPage(tmpFile, pageRef.current, currPageIndexRef.current, paper.ext);

            const piece = {
                id: getId("I"), ...rect, file,
                ...(lasso ? { outline: lasso.map(([px, py]) => [(px - rect.x) / rect.width, (py - rect.y) / rect.height]) } : {}),
            };
            const cutElem = { id: getId("C"), ...rect, ...(lasso ? { points: lasso } : {}), piece, ...plan };
            // only a selection until it is moved, deleted or copied: not in the history yet
            queue.current.pushCut(cutElem, true);
            pendingCutRef.current = { cutId: cutElem.id, pieceId: piece.id, entry: cutElem };
            queue2state();
            selectPiece(piece.id);
            analyticEvent(LocalAnalyticEvent.cut_used);
        });
    }

    // A copy of the piece and everything on it, a little off the original.
    // Copying a selection leaves the page as it was: only the copy is a piece.
    function handleCopyPiece(id: string) {
        const piece = imagesRef.current.find(img => img.id === id);
        if (!piece) return;
        const offset = 30 / ratioRef.current;
        const maxX = canvasSizeRef.current.width / ratioRef.current - piece.width;
        const x = Math.max(0, Math.min(piece.x + offset, maxX)), y = piece.y + offset;
        const copyId = getId("I");
        const pending = pendingCutRef.current?.pieceId === id ? pendingCutRef.current.entry : undefined;
        if (pending) {
            discardPendingCut(false); // its image file is the copy's
            queue.current.pushCut({
                ...pending, id: getId("C"),
                piece: { ...pending.piece, id: copyId, x, y },
                copy: { dx: x - pending.piece.x, dy: y - pending.piece.y },
            });
        } else {
            queue.current.pushPieceCopy({ id: copyId, from: id, x, y });
        }
        queue2state();
        selectPiece(copyId);
        save();
    }

    // -------------------------------------------------------------------------
    //                          TEXT HANDLERS
    // -------------------------------------------------------------------------

    async function saveText() {
        if (modeRef.current != EditModes.Text) return;
        const textElem = textsRef.current.find(t => t.id == currentEditedRef.current.textId);
        if (textElem) {
            // verify text elem has changed
            if (textElem.backup) {
                const spansBefore = JSON.stringify(JSON.parse(textElem.backup).spans ?? []);
                const changedElem = restoreElement(textElem) as SketchText;
                const origElem = textElem as SketchText;
                // compare the text elements
                if (changedElem.text != origElem.text ||
                    changedElem.color != origElem.color ||
                    changedElem.fontSize != origElem.fontSize ||
                    changedElem.rtl != origElem.rtl ||
                    changedElem.alignment != origElem.alignment ||
                    changedElem.bold != origElem.bold ||
                    changedElem.italic != origElem.italic ||
                    changedElem.underline != origElem.underline ||
                    changedElem.fontFamily != origElem.fontFamily ||
                    changedElem.x != origElem.x ||
                    changedElem.y != origElem.y ||
                    JSON.stringify(changedElem.spans ?? []) != spansBefore) {

                    // remove the current selection height temp attr
                    delete origElem.tempTop2CursorHeight;
                    changedElem.pieceId = textOwner(changedElem);

                    // Check if there's a pending page height increase
                    if (origElem.pendingPageHeightIncrease) {
                        const pendingHeight = origElem.pendingPageHeightIncrease;
                        delete origElem.pendingPageHeightIncrease;

                        // Push both text and page resize together
                        queue.current.pushMany([
                            { elem: changedElem, type: 'text' },
                            { elem: { height: pendingHeight }, type: 'changePageHeightAddition' }
                        ]);

                        //trace("Pushed text and page resize together:", pendingHeight);
                    } else {
                        queue.current.pushText(changedElem);
                    }

                    queue2state();
                    await save();

                    // Track text added/edited
                    analyticEvent(LocalAnalyticEvent.text_edited, {
                        font_size: categorizeCount(changedElem.fontSize),
                        in_table: changedElem.tableId !== undefined
                    });
                }
                updateCurrentEdited({ textId: undefined });

            } else {
                // new text element
                if (textElem.text != "") {
                    textElem.pieceId = textOwner(textElem);
                    // Check if there's a pending page height increase
                    if (textElem.pendingPageHeightIncrease) {
                        const pendingHeight = textElem.pendingPageHeightIncrease;
                        delete textElem.pendingPageHeightIncrease;

                        // Push both text and page resize together
                        queue.current.pushMany([
                            { elem: textElem, type: 'text' },
                            { elem: { height: pendingHeight }, type: 'changePageHeightAddition' }
                        ]);

                        //trace("Pushed new text and page resize together:", pendingHeight);
                    } else {
                        queue.current.pushText(textElem);
                    }

                    queue2state();
                    await save();

                    // Track new text
                    analyticEvent(LocalAnalyticEvent.text_added, {
                        font_size: categorizeCount(textElem.fontSize),
                        in_table: textElem.tableId !== undefined
                    });
                }
                updateCurrentEdited({ textId: undefined });
            }
        }
    }

    function selectText(textElem: SketchText) {
        backupElement(textElem);
        updateCurrentEdited({ textId: textElem.id });

        // Update the font and color based on the selected text
        setFontSize(textElem.fontSize * ratioRef.current);
        setTextColor(textElem.color);
        setTextAlignment(textElem.alignment);
        setTextFont(textElem.fontFamily);
        setTextBold(textElem.bold || false);
        setTextItalic(textElem.italic || false);
        setTextUnderline(textElem.underline || false);
    }

    async function handleCanvasClick(p: SketchPoint, elem: ElementBase | TableContext | undefined) {
        if (isTextMode()) {
            await saveText();

            if (elem && 'id' in elem) {
                // click on existing text
                const textElem = textsRef.current.find(t => t.id == elem.id);
                if (textElem) {
                    selectText(textElem);
                }
            } else {
                if (elem && "cell" in elem && elem.cell) {
                    // search tableCell
                    const textElem = textsRef.current.find(t => elem.cell && t.x == elem.cell[0] && t.y == elem.cell[1]);
                    if (textElem) {
                        selectText(textElem);
                        return;
                    }
                }
                //trace("new text", fontSizeRef.current, ratioRef.current)
                const newTextElem: SketchText = {
                    id: getId("T"),
                    text: "",
                    color: textColorRef.current,
                    rtl: textAlignmentRef.current == 'Right',
                    alignment: textAlignmentRef.current,
                    fontSize: fontSizeRef.current / ratioRef.current,
                    fontFamily: textFontRef.current,
                    bold: textBoldRef.current,
                    italic: textItalicRef.current,
                    underline: textUnderlineRef.current,
                    x: p[0],
                    y: p[1],
                };
                // a text belongs to the piece it is typed on
                const textPieceId = pieceAt(p);
                if (textPieceId && !(elem && "cell" in elem)) newTextElem.pieceId = textPieceId;
                if (elem && "cell" in elem) {
                    // clicked a table
                    const tableContext = elem as TableContext;
                    newTextElem.tableId = tableContext.elem.id;
                    newTextElem.x = tableContext.cell && tableContext.cell[0] || 0;
                    newTextElem.y = tableContext.cell && tableContext.cell[1] || 0;
                }
                updateCurrentEdited({ textId: newTextElem.id });
                textsRef.current.push(newTextElem);
            }

            setTexts([...textsRef.current]);
        } else if (modeRef.current === EditModes.Ruler && elem && "id" in elem) {
            const lineElem = linesRef.current.find(line => line.id == elem.id);
            if (lineElem) {
                updateCurrentEdited({ lineId: elem.id });
                setLines([...linesRef.current]);
            }
        } else if (modeRef.current === EditModes.Fill) {
            performFill(p);
        } else if (modeRef.current === EditModes.Cut) {
            // tapping a piece (cut or imported image) or a text selects it, tapping elsewhere deselects
            if (elem && "id" in elem && textsRef.current.some(t => t.id === elem.id)) {
                selectTextToMove(elem.id);
            } else if (elem && "id" in elem && imagesRef.current.some(img => img.id === elem.id)) {
                selectPiece(elem.id);
            } else {
                deselectPiece();
            }
        } else if (modeRef.current === EditModes.Image && elem && "id" in elem) {
            //trace("set current image")
            updateCurrentEdited({ imageId: elem.id });
        } else if (modeRef.current === EditModes.Audio) {
            // first check if an edited recording exists
            const audio = audiosRef.current.find(ae => ae.editMode);
            if (audio) {
                // move it
                audio.x = p[0];
                audio.y = p[1];
                setAudios([...audiosRef.current]);
                return;
            }
            const audioElem = {
                id: getId("Aud"),
                type: "audio",
                x: p[0],
                y: p[1],
                editMode: true,
            } as SketchElement;
            //queue.current.pushAudio(audioElem);
            audiosRef.current.push(audioElem);
            setAudios([...audiosRef.current]);
        }
    }

    function handleTextChanged(id: string, newText: string, edited?: { start: number; end: number }) {
        //trace("handleTextChanged", newText)
        const textElem = textsRef.current.find(t => t.id == id);
        if (textElem) {
            // styled ranges stay on their characters
            textElem.spans = updateSpansForEdit(textElem.spans, textElem.text, newText, edited);
            textElem.text = newText;
        }
        setTexts([...textsRef.current]);

        verifyCurrentEditTextIsVisible();
    }


    // Formats part of the text being edited; saved with the rest of the edit
    // Formats [start, end) of a text; with no selection (start == end), the whole text box
    function handleFormatText(id: string, start: number, end: number, patch: SpanStyle) {
        const textElem = textsRef.current.find(t => t.id == id);
        if (!textElem) return;
        if (start == end) {
            // the text's own style; parts styled otherwise follow it
            const { fontSize, ...flags } = patch;
            if (fontSize !== undefined) setFontSize(fontSize * ratioRef.current); // parts' sizes scale along
            if (flags.bold !== undefined) setTextBold(flags.bold);
            if (flags.italic !== undefined) setTextItalic(flags.italic);
            if (flags.underline !== undefined) setTextUnderline(flags.underline);
            const cleared = Object.fromEntries(Object.keys(flags).map(k => [k, undefined]));
            textElem.spans = applySpanStyle(textElem.spans, textElem.text.length, 0, textElem.text.length, cleared);
            textElem.width = undefined;
            setTexts([...textsRef.current]);
            return;
        }
        textElem.spans = applySpanStyle(textElem.spans, textElem.text.length, start, end, patch);
        textElem.width = undefined; // remeasure: sizes and weights change the width
        setTexts([...textsRef.current]);
    }

    // Cut/copy/paste for a selection in the text being edited (the iOS menu is hidden then)
    async function handleTextClipboard(id: string, start: number, end: number, action: "cut" | "copy" | "paste") {
        const textElem = textsRef.current.find(t => t.id == id);
        if (!textElem) return;
        const replaceSelection = (inserted: string) =>
            handleTextChanged(id, textElem.text.substring(0, start) + inserted + textElem.text.substring(end), { start, end });
        if (action === "paste") {
            const pasted = await Clipboard.getString();
            if (pasted) replaceSelection(pasted);
            return;
        }
        Clipboard.setString(textElem.text.substring(start, end));
        if (action === "cut") replaceSelection("");
    }

    // -------------------------------------------------------------------------
    //                          MOVE / DRAG HANDLERS
    // -------------------------------------------------------------------------
    function handleMove(type: MoveTypes, id: string, p: SketchPoint) {
        isDraggingElementRef.current = true;
        let [x, y] = p;
        const r = ratioRef.current;
        const z = zoomRef.current;
        const cw = canvasSizeRef.current.width;
        const ch = canvasSizeRef.current.height;
        const offx = moveCanvasRef.current.x;
        const offy = moveCanvasRef.current.y;
        const mr = sideMarginRef.current;
        const pm = dimensions.toolbarMargin;
        const kbh = keyboardHeightRef.current - dimensions.toolbarMargin;

        const getElemBox = () => {
            let elem: any;
            let moveOffset: Offset = { x: 0, y: 0 }
            if (type === MoveTypes.Text) {
                elem = textsRef.current.find(t => t.id === id);
                moveOffset.x = elem?.rtl ? -35 : -15;
                moveOffset.y = -7;
            } else if (type === MoveTypes.ImageMove) {
                elem = imagesRef.current.find(image => image.id == id);
                moveOffset = { x: -15, y: 0 }
            } else if (type === MoveTypes.TableMove) {
                elem = tablesRef.current.find(table => table.id == id);

                if (elem) {
                    const horizontalLines = calcEffectiveHorizontalLines(elem, canvasSizeRef.current.height / ratioRef.current, textsRef.current);

                    return {
                        moveOffset: { x: -15, y: -15 },
                        x: elem.verticalLines[0],
                        y: horizontalLines[0],
                        width: tableWidth(elem),
                        height: horizontalLines[horizontalLines.length - 1] - horizontalLines[0],
                        moveIconOnRight: false,
                    };
                }
            } else if (type === MoveTypes.ElementMove) {
                elem = audiosRef.current.find(au => au.id == id);
                moveOffset = { x: 20, y: 20 };
            }
            if (elem) {
                const box = {
                    x: elem.x, y: elem.y,
                    // Text elements reflow as they move, so don't use their width for boundary checks
                    width: type === MoveTypes.Text ? 0 : Math.max(elem.width, 20),
                    height: elem.height,
                    moveIconOnRight: false,
                    moveOffset,
                };
                if (type === MoveTypes.Text && elem.rtl) {
                    box.moveIconOnRight = true
                }
                return box
            }

            //trace("Default elem box")
            return { x, y, width: 0, height: 0, moveIconOnRight: false, moveOffset };
        }

        const elemBox = getElemBox();

        const marginRight = type === MoveTypes.Text ? (elemBox.moveIconOnRight ? 15 : 20) : 0;

        if (x + elemBox.moveOffset.x < 0) {
            //trace("hit left", x + elemBox.moveOffset.x, 0)
            x = 0 - elemBox.moveOffset.x;
        }
        let xRight = x + (elemBox.moveIconOnRight ? 0 : elemBox.width);



        if ((xRight - elemBox.moveOffset.x - marginRight) * r > cw) {
            //trace("hit right", (xRight - elemBox.moveOffset.x) * r, cw, marginRight)
            x = cw / r + elemBox.moveOffset.x + marginRight;
            if (!elemBox.moveIconOnRight) {
                x -= elemBox.width;
            }

        }

        if (y < 0) y = 0;
        if ((y + elemBox.height - elemBox.moveOffset.y) * r > ch) {
            //trace("hit bottom", elemBox, cw, ch)
            y = ch / r - elemBox.height + elemBox.moveOffset.y;;
        }

        let rMoveX = 0;
        let rMoveY = 0;
        if ((x + offx + mr) / z < 30) {
            //trace("push left")
            rMoveX = 25;
        }

        if ((y - 15 + offy - dimensions.toolbarMargin) / z < 5) {
            //trace("push up")
            rMoveY = 25;
        }

        const yBottom = (y + elemBox.height) * r;

        const dy = yBottom + offy * r - (ch + pm) / z;
        //trace("move info", dy, kbh)

        if (dy + kbh / z > -5) {
            //trace("push down")
            rMoveY = -25;
        }

        const dx = xRight * r + offx * r - (cw + mr) / z;

        if (dx > 0) {
            //trace("push right")
            rMoveX = -25;
        }


        if (!moveRepeatRef.current && ((rMoveX && rMoveX != 0) || (rMoveY && rMoveY != 0))) {
            moveRepeatRef.current = {
                interval: setInterval(() => {
                    //trace("repeat", moveRepeatRef.current?.offset)
                    if (moveRepeatRef.current?.offset) {
                        handleMoveCanvas({
                            x: moveCanvasRef.current.x + moveRepeatRef.current.offset.x,
                            y: moveCanvasRef.current.y + moveRepeatRef.current.offset.y,
                        });
                    }
                }, 100),
                offset: { x: 0, y: 0 },
            }
        }
        if (moveRepeatRef.current) moveRepeatRef.current.offset.x = rMoveX;
        if (moveRepeatRef.current) moveRepeatRef.current.offset.y = rMoveY;


        if (type === MoveTypes.Text) {
            const textElem = textsRef.current.find(t => t.id === id);
            if (textElem && modeRef.current === EditModes.Cut) {
                // moving a text with the select tool: it is selected, and saved on drop
                if (currentEditedRef.current.selectedTextId !== id) selectTextToMove(id);
                if (!textElem.backup) backupElement(textElem);
            }
            if (textElem) {
                textElem.x = x;
                textElem.y = y;
                setTexts([...textsRef.current]);
            }
        } else if (type === MoveTypes.LineStart || type === MoveTypes.LineEnd || type === MoveTypes.LineMove) {
            const line = linesRef.current.find(line => line.id == id);
            if (line) {
                if (!line.backup) {
                    backupElement(line)
                }
                if (type === MoveTypes.LineStart) {
                    line.from = [x, y];
                } else if (type === MoveTypes.LineEnd) {
                    line.to = [x, y];
                } else {
                    const dx = line.to[0] - line.from[0];
                    const dy = line.to[1] - line.from[1];
                    line.from = [x, y];
                    line.to = [x + dx, y + dy];
                }
                setLines([...linesRef.current]);
            }

        } else if (type === MoveTypes.ImageMove || type === MoveTypes.ImageResize) {
            // dragging a piece selects it right away (this may drop another selection, replaying the page)
            if (activePieceIdRef.current !== id && imagesRef.current.some(image => image.id == id)) {
                selectPiece(id);
            }
            const imgElem = imagesRef.current.find(image => image.id == id);
            if (imgElem) {
                if (!imgElem.backup) {
                    backupElement(imgElem)
                    imgElem.aspectRatio = imgElem.width / imgElem.height;
                }
                if (type === MoveTypes.ImageMove) {
                    imgElem.x = x;
                    imgElem.y = y;
                } else {
                    const delta = (x - imgElem.x) - imgElem.width;
                    imgElem.width += delta;
                    imgElem.height += delta / (imgElem.aspectRatio || 1)
                    if (imgElem.width < 50) {
                        imgElem.width = 50;
                        imgElem.height = 50 / (imgElem.aspectRatio || 1)
                    }

                }
                setImages([...imagesRef.current]);
            }
        } else if (type === MoveTypes.TableMove || type === MoveTypes.TableResize) {
            const table = tablesRef.current.find(table => table.id == id);
            if (table) {
                if (!table.backup) {
                    backupElement(table);
                }

                if (type === MoveTypes.TableMove) {
                    const dx = x - table.verticalLines[0];
                    table.verticalLines = table.verticalLines.map(vLine => vLine + dx);

                    const dy = y - table.horizontalLines[0];
                    table.horizontalLines = table.horizontalLines.map(hLine => hLine + dy);
                } else {
                    const dx = x - arrLast(table.verticalLines);
                    const dy = y - arrLast(table.horizontalLines);
                    table.verticalLines = table.verticalLines.map((vLine, i) => {
                        if (i == 0) return vLine;
                        const ratio = (table.verticalLines[i] - table.verticalLines[0]) / tableWidth(table);
                        return vLine + dx * ratio;
                    });

                    const horizontalLines = calcEffectiveHorizontalLines(table, canvasSizeRef.current.height / ratioRef.current, textsRef.current)

                    table.horizontalLines = horizontalLines.map((hLine, i) => {
                        if (i == 0) return hLine;
                        const ratio = (horizontalLines[i] - horizontalLines[0]) / tableHeight(table);
                        return hLine + dy * ratio;
                    });
                }
                setTables([...tablesRef.current]);
            }
        } else if (type === MoveTypes.ElementMove) {
            const audioElem = audiosRef.current.find(au => au.id == id);
            if (audioElem) {
                if (!audioElem.backup) {
                    backupElement(audioElem)
                }
                audioElem.x = x - 50;
                audioElem.y = y - 50;
                setAudios([...audiosRef.current]);
            }
        }
    }

    function handleMoveEnd(type: MoveTypes, id: string) {
        isDraggingElementRef.current = false;
        if (moveRepeatRef.current) {
            //trace("end repeat")
            clearInterval(moveRepeatRef.current.interval);
            moveRepeatRef.current = undefined;
        }
        verifyCurrentEditTextIsVisible();


        if (type === MoveTypes.Text && modeRef.current === EditModes.Cut) {
            const textElem = textsRef.current.find(t => t.id === id);
            if (textElem?.backup) {
                const changed = restoreElement(textElem) as SketchText;
                if (changed.x !== textElem.x || changed.y !== textElem.y) {
                    changed.pieceId = textOwner(changed); // it lies on the paper it is dropped on
                    (changed as any).raise = true; // and comes to the top
                    queue.current.pushText(changed);
                    save();
                    queue2state();
                }
            }
        } else if (type === MoveTypes.LineStart || type === MoveTypes.LineEnd || type === MoveTypes.LineMove) {
            //console.log("Move end", linesRef.current);
            const line = linesRef.current.find(line => line.id == id);
            if (line) {
                queue.current.pushLine(restoreElement(line));
                save();
                queue2state();
            }
        } else if (type === MoveTypes.ImageMove || type === MoveTypes.ImageResize) {
            const imgElem = imagesRef.current.find(image => image.id == id);
            if (imgElem) {
                const { x, y, width, height } = restoreElement(imgElem) as SketchImage;
                // only the new place (no file: evicting this from the redo queue would delete it);
                // touched, it comes to the top (layered). Moving a selection cuts it out: one undo for both
                queue.current.pushImagePosition({ id, x, y, width, height, layered: true }, commitPendingCut(id));
                save();
                queue2state();
                // a moved piece stays selected
                selectPiece(id);
            }
        } else if (type === MoveTypes.TableMove || type === MoveTypes.TableResize) {
            const table = tablesRef.current.find(table => table.id == id);
            if (table && table.backup) {
                queue.current.pushTable(restoreElement(table));
                save();
                queue2state();
            }
        } else if (type === MoveTypes.ElementMove) {
            const audioElem = audiosRef.current.find(au => au.id == id);
            if (audioElem && !audioElem.editMode) {
                queue.current.pushAudioPosition(restoreElement(audioElem));
                save();
                queue2state();
            }
        }
    }

    function handleMoveTablePart(p: SketchPoint, tableContext: TableContext) {
        const table = tablesRef.current.find(t => t.id == tableContext.elem.id);
        if (table) {
            //trace("Table part move", p, tableContext)
            if (!table.backup) {
                backupElement(table);
            }


            if (tableContext.hLine != undefined && tableContext.hLine > 0 && tableContext.hLine < table.horizontalLines.length - 1) {
                // not allow move beyond the two adjecent lines
                const horizontalLines = calcEffectiveHorizontalLines(table, canvasSizeRef.current.height / ratioRef.current, textsRef.current)
                if (p[1] <= horizontalLines[tableContext.hLine - 1] || p[1] >= horizontalLines[tableContext.hLine + 1]) return;

                // calculate the added size to all rows before this
                const prevRowsDelta = horizontalLines[tableContext.hLine - 1] - table.horizontalLines[tableContext.hLine - 1];

                // find text elements of this line:
                const rowTexts = textsRef.current.filter(t => t.tableId == table.id && t.y + 1 == tableContext.hLine);
                for (let rowText of rowTexts) {
                    if (rowText.height && p[1] - horizontalLines[tableContext.hLine - 1] < rowText.height) {
                        // trying to resize the line smaller than the heighest text in the row
                        //trace("limit resize row", rowText.height, p[1] - table.horizontalLines[tableContext.hLine - 1])
                        return;
                    }
                }

                table.horizontalLines[tableContext.hLine] = p[1] - prevRowsDelta;
            }
            if (tableContext.vLine != undefined && tableContext.vLine > 0 && tableContext.vLine < table.verticalLines.length - 1) {
                // not allow move beyond the two adjecent lines
                if (p[0] <= table.verticalLines[tableContext.vLine - 1] || p[0] >= table.verticalLines[tableContext.vLine + 1]) return;
                table.verticalLines[tableContext.vLine] = p[0];
            }

            setTables([...tablesRef.current]);
        }
    }

    function handleMoveTablePartEnd(tableContext: TableContext) {
        const table = tablesRef.current.find(t => t.id == tableContext.elem.id);
        if (table && table.backup) {
            queue.current.pushTable(restoreElement(table));
            queue2state();
            save();
        }
    }

    // -------------------------------------------------------------------------
    //                          DELETE HANDLER
    // -------------------------------------------------------------------------
    function handleDelete(type: ElementTypes, id: string) {
        if (type === ElementTypes.Line) {
            queue.current.pushDeleteLineNew(id);
            save();
            queue2state();

            analyticEvent(LocalAnalyticEvent.element_deleted, { element_type: 'ruler' });
        } else if (type == ElementTypes.Image) {
            // deleting a selection cuts it out: one undo step for both
            queue.current.pushDeleteImage({ id }, commitPendingCut(id));
            if (id === activePieceIdRef.current) deselectPiece();
            save();
            queue2state();

            analyticEvent(LocalAnalyticEvent.element_deleted, { element_type: 'image' });
        } else if (type == ElementTypes.Element && modeRef.current == EditModes.Audio) {
            queue.current.pushDeleteAudio({ id });
            queue2state();
            save();

            analyticEvent(LocalAnalyticEvent.element_deleted, { element_type: 'audio' });
        }
    }

    // -------------------------------------------------------------------------
    //                          TEXT OVERFLOW
    // -------------------------------------------------------------------------
    function handleTextYOverflow(elemId: string) {
        //console.log("End of page reached", elemId);

        const textElem = textsRef.current.find(t => t.id == elemId);
        if (textElem) {

            // Update page height immediately for rendering
            setPageHeightAddition(prev => {
                textElem.pendingPageHeightIncrease = prev + 200
                return textElem.pendingPageHeightIncrease;
            });
            //trace("page height with addition", textElem.pendingPageHeightIncrease)
        }
    }

    // -------------------------------------------------------------------------
    //                          TOOLBAR OR MODE HANDLERS
    // -------------------------------------------------------------------------
    function afterUndoRedo(isUndo: boolean = true) {
        // an undone selection is gone
        if (pendingCutRef.current && !queue.current.getAll().some((e: any) => e.elem?.id === pendingCutRef.current!.cutId)) {
            pendingCutRef.current = undefined;
        }
        queue2state()
        // the selected piece may have been undone
        if (activePieceIdRef.current && !imagesRef.current.some(img => img.id === activePieceIdRef.current)) {
            deselectPiece();
        }
        save();

        analyticEvent(isUndo ? LocalAnalyticEvent.undo_used : LocalAnalyticEvent.redo_used);
    }

    // Undo All - undo all changes until start or lock (moves to redo queue)
    function handleUndoAll() {
        const undoCount = queue.current.undoAll();
        if (undoCount > 0) {
            queue2state();
            save();
        }
    }

    // Lock current state - prevent undo beyond this point
    function handleLockPage() {
        queue.current.lock();
        setHasLock(true);
        save();
    }

    // Unlock - remove the lock marker
    function handleUnlockPage() {
        if (queue.current.unlock()) {
            setHasLock(false);
            save();
        }
    }

    async function handleEraserPressed() {
        //trace("Eraser pressed");
        if (!eraseModeRef.current &&
            [EditModes.Image, EditModes.Table, EditModes.Text, EditModes.Cut, EditModes.Fill].includes(modeRef.current)) {
            await beforeModeChange();
            setMode(EditModes.Brush);
            toolbarRef.current?.closePicker();
        }
        setEraseMode((prev) => !prev);
    }

    async function handleRulerMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Ruler);
    }
    async function handleTextMode() {
        if (modeRef.current == EditModes.Text) return;
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Text);
    }
    async function handleImageMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Image);

        if (imagesRef.current?.length == 0) {
            toolbarRef.current?.openImageSubMenu();
        } else if (imagesRef.current?.length == 1) {
            updateCurrentEdited({ imageId: imagesRef.current[0].id });
        }
    }
    async function handleAudioMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }

        setMode(EditModes.Audio);
        setAudios([...audiosRef.current]);
    }
    function handleAddAudio() {
        //console.log("Add audio not implemented yet");
    }

    function addImage(srcType: string) {
        getNewPage(srcType, (uri: string) => {
            setBusy(true);
            getImageDimensions(uri).then((imgSize) => {
                const ratio = imgSize.w / imgSize.h;
                // FileSystem.main.resizeImage(uri, Math.round(canvasSizeRef.current.width / 1.5), canvasSizeRef.current.height / 1.5)
                //.then(uri2 => FileSystem.main.attachedFileToPage(uri2, pageRef.current, currPageIndexRef.current, "jpeg"))
                FileSystem.main.attachedFileToPage(uri, pageRef.current, currPageIndexRef.current, "jpeg")
                    .then(imageAttachmentFile => {
                        const img = {
                            id: getId("I"),
                            x: canvasSizeRef.current.width / 2,
                            y: canvasSizeRef.current.height / 2,
                            file: imageAttachmentFile,
                            width: Math.round(120 * ratio / ratioRef.current),
                            height: Math.round(120 / ratioRef.current),
                            layered: true, // a piece in the drawing order (older images stay under all ink)
                        };

                        queue.current.pushImage(img)
                        currentEdited.imageId = img.id;
                        queue2state();
                        save();

                        analyticEvent(LocalAnalyticEvent.image_added, {
                            source: srcType === SRC_CAMERA ? 'camera' : 'gallery'
                        });
                    })
            }).finally(() => setBusy(false));
        },
            //cancel
            () => setBusy(false),
            (err: any) => Alert.alert("Error", err.description),
            navigation,
            {
                selectionLimit: 1,
            });
    }

    // Brush Mode
    async function onBrushMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Brush);
    }

    // Marker Mode
    async function onMarkerMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Marker);
    }

    async function handleCutMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Cut);
    }

    async function handleFillMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Fill);
    }

    // Voice Mode
    function onVoiceMode() {
        //console.log("Not implemented yet");
    }

    // Table Mode
    async function handleTableMode() {
        await beforeModeChange();
        if (eraseModeRef.current) {
            setEraseMode(false);
        }
        setMode(EditModes.Table);
        return tablesRef.current.length > 0;
    }

    // Checking if we are in a particular mode
    function isTableMode() {
        return modeRef.current === EditModes.Table;
    }
    function isMarkerMode() {
        return modeRef.current === EditModes.Marker;
    }
    function isRulerMode() {
        return modeRef.current === EditModes.Ruler;
    }
    function isTextMode() {
        return modeRef.current === EditModes.Text;
    }

    function isBrushMode() {
        return modeRef.current === EditModes.Brush;
    }

    const TableActions = {
        delete: (id: string) => {
            const table = tablesRef.current.find(t => t.id === id);
            if (table) {
                analyticEvent(LocalAnalyticEvent.element_deleted, {
                    element_type: 'table',
                    columns: categorizeCount(table.verticalLines.length - 1),
                    rows: categorizeCount(table.horizontalLines.length - 1)
                });
            }

            //trace("Delete table", id)
            queue.current.pushDeleteTableNew(id);
            queue2state()
            save();
        },
        addTable: (cols: number, rows: number, color: string, borderWidth: number, style: any) => {
            if (tablesRef.current.length > 0) return;

            const newTable = {
                id: getId("TL"),
                color,
                strokeWidth: borderWidth,
                verticalLines: [],
                horizontalLines: [],
            } as SketchTable;

            const bottomMargin = dimensions.toolbarHeight * 2;
            const topMargin = dimensions.toolbarHeight * 1.4;
            const sideMargin = 50;
            const colWidth = Math.floor((canvasSizeRef.current.width / ratioRef.current - sideMargin * 2) / cols - 1);
            const rowHeight = Math.floor((canvasSizeRef.current.height / ratioRef.current - topMargin - bottomMargin) / rows);

            for (let i = 0; i <= cols; i++) {
                newTable.verticalLines.push(sideMargin + i * colWidth);
            }
            for (let i = 0; i <= rows; i++) {
                newTable.horizontalLines.push(topMargin + i * rowHeight);
            }
            //trace("Add Table")
            queue.current.pushTable(newTable);
            queue2state();
            save();

            analyticEvent(LocalAnalyticEvent.table_added, {
                columns: categorizeCount(cols),
                rows: categorizeCount(rows)
            });
        },
        setRowsOrColumns: (newVal: number, isCols: boolean) => {
            if (newVal < 1) return;
            if (tablesRef.current.length > 0 &&
                (isCols && tablesRef.current[0].verticalLines.length - 1 != newVal ||
                    !isCols && tablesRef.current[0].horizontalLines.length - 1 != newVal)) {

                const changed = cloneElem(tablesRef.current[0]);
                const changeAtBegining = isCols && isRTL();

                const array = isCols ? changed.verticalLines : changed.horizontalLines;
                const newArray = [];
                const lastElemSize = changeAtBegining ? array[1] - array[0] : arrLast(array) - array[array.length - 2];
                let isGrowing = true;
                let begin = 0, end = -2;
                if (newVal < array.length - 1) {

                    if (changeAtBegining) {
                        newArray.push(array[0]);
                        begin = 2, end = array.length;
                    }

                    newArray.push(...array.slice(begin, end));

                    if (!changeAtBegining) {
                        newArray.push(arrLast(array));
                    }
                    isGrowing = false;

                } else if (newVal >= array.length) {
                    if (changeAtBegining) {
                        newArray.push(array[0]);
                    }
                    newArray.push(...array);

                    if (!changeAtBegining) {
                        newArray.push(arrLast(array));
                    }
                }

                // Adjust the other elements
                let accDelta = 0;
                if (changeAtBegining) {
                    for (let i = newArray.length - 1; i > 1; i--) {
                        const elemSize = newArray[i] - newArray[i - 1];
                        accDelta = isGrowing ?
                            accDelta + (elemSize / newArray.length) :
                            accDelta - (lastElemSize / (newArray.length - 1))
                        //trace("change ", i, accDelta)
                        newArray[i - 1] += accDelta;
                    }
                } else {
                    for (let i = 1; i < newArray.length - 1; i++) {
                        const elemSize = newArray[i] - newArray[i - 1];
                        accDelta = isGrowing ?
                            accDelta - (elemSize / (newArray.length)) :
                            accDelta + (lastElemSize / (newArray.length - 1))
                        newArray[i] += accDelta;
                    }
                }
                if (isCols) {
                    changed.verticalLines = newArray;
                } else {
                    changed.horizontalLines = newArray;;
                }

                queue.current.pushTable(changed);
                queue2state();
                save();
            }
        },
        setBorderWidth: (borderWidth: number) => {
            if (tablesRef.current.length > 0 && tablesRef.current[0].strokeWidth != borderWidth) {
                const changed = cloneElem(tablesRef.current[0]);
                changed.strokeWidth = borderWidth;
                queue.current.pushTable(changed);
                queue2state();
                save();
            }
        },
        setBorderStyle: (borderStyle: string) => {
            const strokeDash = !borderStyle || borderStyle == "0,0" ? [0, 0] : borderStyle.split(",");
            if (tablesRef.current.length > 0 && tablesRef.current[0].strokeDash != strokeDash) {
                const changed = cloneElem(tablesRef.current[0]);
                changed.strokeDash = strokeDash;
                queue.current.pushTable(changed);
                queue2state();
                save();
            }
        }
    };


    function updateCurrentEditedElements() {
        if (modeRef.current == EditModes.Text && currentEditedRef.current.textId) {
            const textElem = textsRef.current.find(t => t.id == currentEditedRef.current.textId);
            if (textElem) {
                const fontChanged = textElem.fontFamily !== textFontRef.current;
                const boldChanged = textElem.bold !== textBoldRef.current;
                const italicChanged = textElem.italic !== textItalicRef.current;
                const underlineChanged = textElem.underline !== textUnderlineRef.current;

                textElem.color = textColorRef.current;
                const newFontSize = fontSizeRef.current / ratioRef.current;
                if (textElem.fontSize && Math.abs(newFontSize - textElem.fontSize) > 0.01) {
                    // sizes set on parts of the text change in proportion
                    textElem.spans = scaleSpanSizes(textElem.spans, newFontSize / textElem.fontSize);
                }
                textElem.fontSize = newFontSize;
                textElem.alignment = textAlignmentRef.current;
                textElem.fontFamily = textFontRef.current;
                textElem.bold = textBoldRef.current;
                textElem.italic = textItalicRef.current;
                textElem.underline = textUnderlineRef.current;
                if (!textElem.tableId) {
                    textElem.rtl = textAlignmentRef.current == "Right";
                }
                // Force width remeasurement when font or styling changes by clearing width
                if (fontChanged || boldChanged || italicChanged || underlineChanged) {
                    textElem.width = undefined;
                    //console.log("style changed - recalc width")
                }
                setTexts([...textsRef.current]);
            }
        }
    }

    function handleSelectColor(newColor: string) {
        if (isBrushMode()) {
            setBrushColor(newColor)
        } else if (isRulerMode()) {
            setRulerColor(newColor);
            if (currentEditedRef.current.lineId) {
                const lineElem = linesRef.current.find(line => line.id == currentEditedRef.current.lineId);
                if (lineElem) {
                    const cloned = cloneElem(lineElem);
                    cloned.color = newColor;
                    queue.current.pushLine(cloned);
                    queue2state();
                    save();
                }
            }
        } else if (isTextMode()) {
            setTextColor(newColor);
        } else if (isMarkerMode()) {
            setMarkerColor(newColor);
        } else if (modeRef.current === EditModes.Fill) {
            setFillColor(newColor);

        } else if (isTableMode()) {
            setTableColor(newColor);
            if (tablesRef.current.length > 0) {
                const changed = cloneElem(tablesRef.current[0]);
                changed.color = newColor;
                queue.current.pushTable(changed);
                queue2state()
                save();
            }
        }
    }

    function onTextSize(size: number) {
        setFontSize(size);
    }
    function onTextAlignment(newTextAlignment: string) {
        setTextAlignment(newTextAlignment);
    }
    function onBrushSize(brushSize: number) {
        if (modeRef.current == EditModes.Ruler) {
            setRulerStrokeWidth(brushSize);
            const lineElem = linesRef.current.find(line => line.id == currentEditedRef.current.lineId);
            if (lineElem) {
                const cloned = cloneElem(lineElem);
                cloned.strokeWidth = brushSize;
                queue.current.pushLine(cloned);
                queue2state();
                save();
            }
        } else {
            setStrokeWidth(brushSize);
        }
    }
    function onMarkerSize(markerSize: number) {
        setMarkerWidth(markerSize);
    }

    // NEW OR UPDATED: stub for handleToolbarDimensionChange
    function handleToolbarDimensionChange(height: number, floatingToolbarHeight: number) {
        toolbarHeightRef.current = height;
        setToolbarHeight(height);
        setFloatingToolbarHeight(floatingToolbarHeight);
        //console.log("Toolbar dimension changed:", height, floatingToolbarHeight);
    }

    // -------------------------------------------------------------------------
    //                          RENDER
    // -------------------------------------------------------------------------


    function mode2ElementType(mode: EditModes): ElementTypes {
        if (mode == EditModes.Brush || mode == EditModes.Marker) {
            return ElementTypes.Sketch
        }
        if (mode == EditModes.Audio) {
            return ElementTypes.Element
        }
        return mode as unknown as ElementTypes;
    }

    function handleAddBlankPage(blankType: number) {
        FileSystem.main.getStaticPageTempFile(blankType).then(uri => {
            const pageTypeMap: { [key: number]: string } = {
                [FileSystem.StaticPages.Blank]: 'blank',
                [FileSystem.StaticPages.Lines]: 'lines',
                [FileSystem.StaticPages.Math]: 'math'
            };
            analyticEvent(LocalAnalyticEvent.subpage_added, {
                source: 'template',
                page_type: pageTypeMap[blankType] || 'blank'
            });

            addNewPage(uri, SRC_FILE, true, blankType)
        });
    }

    function addNewPage(uri: string, src: string, isBlank: boolean, pageType: number | undefined) {
        if (!isBlank) {
            analyticEvent(LocalAnalyticEvent.subpage_added, {
                source: src
            });
        }
        navigation.navigate('SavePhoto', {
            sheet: undefined,
            folder: undefined,
            uri,
            isBlank,
            pageType,
            imageSource: src,
            addToExistingPage: pageRef.current,
            goHomeAndThenToEdit: route.params.goHomeAndThenToEdit,
            pageIndex: pageRef.current.count,
            returnFolderCallback: undefined,
            saveNewFolder: undefined,
            title: translate("AddPageMenuTitle"),
        })
    }

    function handleNewPage(srcType: string) {
        //trace("handleNewPage", srcType);
        getNewPage(srcType,
            // OK
            (uri: string) => {
                setBusy(true);
                addNewPage(uri, srcType, false, undefined)
            },
            //cancel
            () => setBusy(false),
            // Error
            (err: any) => Alert.alert("Error", err.description),
            navigation,
            {
                selectionLimit: 1,
            })
            .finally(() => setBusy(false));
    }

    function handleDeletePage() {
        Alert.alert(translate("BeforeDeleteSubPageTitle"), translate("BeforeDeleteSubPageQuestion"),
            [
                {
                    text: translate("BtnDelete"), onPress: async () => {
                        analyticEvent(LocalAnalyticEvent.subpage_deleted, {
                            page_index: currPageIndexRef.current
                        });

                        let updatedPage = await FileSystem.main.deletePageInSheet(pageRef.current, currPageIndexRef.current);
                        let index = currPageIndexRef.current;
                        if (index > 0) {
                            index--;
                        }
                        loadPage(updatedPage, index);
                    },
                    style: 'destructive'
                },
                {
                    text: translate("BtnCancel"), onPress: () => {
                        //do nothing
                    },
                    style: 'cancel'
                }
            ]
        );
    }

    const moveArrows = (windowSize: ImageSize, keyboardHeight: number, zoom: number, moveCanvas: Offset, toolbarHeight: number, floatingToolbarHeight: number, mode: EditModes) => {
        // Check if scroll buttons are enabled in settings
        const scrollButtonsEnabled = getSetting(SCROLL_BUTTONS.name, SCROLL_BUTTONS.yes) === SCROLL_BUTTONS.yes;

        // If scroll buttons are disabled, don't render anything
        if (!scrollButtonsEnabled) {
            return null;
        }

        const sidesTop = Math.min(windowSize.height / 2 - 35, windowSize.height - keyboardHeight - 95);
        const upDownLeft = windowSize.width / 2 - 35; //half the size of the button
        // Position arrows below both the main toolbar and any floating toolbar (pickers)
        const upDownTop = toolbarHeight + floatingToolbarHeight

        // Vertical movement is possible if zoomed OR if page height exceeds available space
        const pageHeightExceedsSpace = canvasSizeRef.current.height > availableheight();
        const verticalMovePossible = zoom > 1 || pageHeightExceedsSpace;
        const horizMovePossible = zoom > 1;

        // console.log("moveArrows debug:", {
        //     canvasHeight: canvasSizeRef.current.height,
        //     availableHeight,
        //     pageHeightExceedsSpace,
        //     verticalMovePossible,
        //     zoom,
        //     maxYOffset: maxYOffset(),
        //     moveCanvasY: moveCanvas.y
        // });

        const disabledRight = moveCanvas.x <= -maxXOffset();
        const disabledBottom = moveCanvas.y <= -maxYOffset();

        const MoveButton = ({ rotate, onPress, style, disabled }: { rotate: number, onPress: () => void, style: any, disabled: boolean }) => (
            <TouchableOpacity style={[styles.moveCanvasButton, style, { transform: [{ rotate: rotate + 'deg' }] }]}
                onPress={() => { /*console.log("presse move");*/ !disabled && onPress() }} >
                <MyIcon info={{ type: "MI", name: "play-arrow", size: 70, color: disabled ? semanticColors.moveInZoomButtonDisabled : semanticColors.moveInZoomButton }} />
            </TouchableOpacity>
        );

        return (
            <React.Fragment>
                {horizMovePossible && <MoveButton key={1} rotate={180} onPress={() => handleMoveCanvas({ x: moveCanvas.x + 50, y: moveCanvas.y })}
                    style={{ top: sidesTop, left: 10 }} disabled={moveCanvas.x == 0}
                />}
                {horizMovePossible && <MoveButton key={2} rotate={0} onPress={() => handleMoveCanvas({ x: moveCanvas.x - 50, y: moveCanvas.y })}
                    style={{ top: sidesTop, right: 10 }} disabled={disabledRight}
                />}
                {verticalMovePossible && <MoveButton key={3} rotate={270} onPress={() => handleMoveCanvas({ x: moveCanvas.x, y: moveCanvas.y + 50 })}
                    style={{ top: upDownTop + 7, left: upDownLeft - 50 }} disabled={moveCanvas.y == 0}
                />}
                {verticalMovePossible && <MoveButton key={4} rotate={90} onPress={() => handleMoveCanvas({ x: moveCanvas.x, y: moveCanvas.y - 50 })}
                    style={{ top: upDownTop, left: upDownLeft + 50 }} disabled={disabledBottom}
                />}
            </React.Fragment >);
    }

    async function movePage(inc: number) {
        await saveText();

        let currentIndex = -1;
        for (let i = 0; i < pageRef.current.count; i++) {
            if (pageRef.current.getPage(i) == currentFileRef.current) {
                currentIndex = i;
                break;
            }
        }
        let newIndex = currentIndex + inc;
        if (newIndex < 0)
            newIndex = 0;

        if (newIndex >= pageRef.current.count) return;

        analyticEvent(LocalAnalyticEvent.page_navigation, {
            direction: inc > 0 ? 'next' : 'previous',
            page_index: newIndex
        });

        await loadPage(pageRef.current, newIndex);
    }

    async function openPageNavigator() {
        await saveText(); // so the current page's thumbnail is up to date
        analyticEvent(LocalAnalyticEvent.page_navigator_opened, { page_count: pageRef.current.count });
        setShowPageNavigator(true);
    }

    async function goToPage(index: number) {
        setShowPageNavigator(false);
        if (index === currPageIndexRef.current) return;
        await saveText();
        analyticEvent(LocalAnalyticEvent.page_navigation, {
            direction: 'navigator',
            page_index: index
        });
        await loadPage(pageRef.current, index);
    }

    function handleRenderElements(elem: SketchElement) {
        if (elem.type == "audio") {
            return <AudioElement2
                basePath={FileSystem.main.getAttachmentBase(pageRef.current, currPageIndexRef.current)}
                audioFile={elem.file}
                editMode={elem.editMode}
                width={80}
                height={80}
                onUpdateAudioFile={handleUpdateAudioFile}
            />
        }
    }

    function handleElementsAttr(elem: SketchElement): SketchElementAttributes | undefined {
        if (elem.type == "audio" && mode == EditModes.Audio) {
            return { showDelete: true };
        }
    }

    async function handleRename(isRename: boolean) {
        navigation.navigate('SavePhoto', {
            sheet: pageRef.current,
            imageSource: SRC_RENAME,
            folder: route.params.folder,
            name: pageRef.current.name,
            returnFolderCallback: route.params.returnFolderCallback,
            saveNewFolder: route.params.saveNewFolder,
            title: isRename ? translate("RenameFormTitle") : translate("MovePageFormTitle"),
            goHomeAndThenToEdit: route.params.goHomeAndThenToEdit
        });
    }

    async function handleUpdateAudioFile(filePath: string) {
        const audioElem = audiosRef.current.find(au => au.editMode);
        if (audioElem) {
            const audioFile = await FileSystem.main.attachedFileToPage(filePath, pageRef.current, currPageIndexRef.current, "m4a");
            delete audioElem.editMode;
            audioElem.file = audioFile;
            queue.current.pushAudio(audioElem);
            queue2state();
            save();

            analyticEvent(LocalAnalyticEvent.audio_recorded);
        }
    }

    const maxXOffset = () => {
        // Similar to maxYOffset, we need to account for available width
        const scaledCanvasWidth = canvasSizeRef.current.width;
        const availWidth = windowSizeRef.current.width - sideMarginRef.current * 2;

        // Convert both to canvas coordinates by dividing by ratio
        const unscaledCanvasWidth = scaledCanvasWidth / ratioRef.current;
        const unscaledAvailWidth = availWidth / ratioRef.current;

        // When zoomed, multiply by zoom to get visual width
        const visualWidth = unscaledCanvasWidth * zoomRef.current;

        // Excess in canvas coordinates
        const excessWidth = visualWidth - unscaledAvailWidth;

        // Divide by zoom to get scroll offset
        const maxOffset = Math.max(0, excessWidth / zoomRef.current);

        return maxOffset;
    }

    const maxYOffset = () => {
        // canvasSizeRef.current.height is in screen pixels (scaled by ratio)
        // moveCanvas.y is in canvas coordinates (unscaled)
        // We need to return the max offset in canvas coordinates

        const scaledCanvasHeight = canvasSizeRef.current.height;
        const availHeight = availableheight();

        // Convert both to canvas coordinates by dividing by ratio
        const unscaledCanvasHeight = scaledCanvasHeight / ratioRef.current;
        const unscaledAvailHeight = availHeight / ratioRef.current;

        // When zoomed, multiply by zoom to get visual height
        const visualHeight = unscaledCanvasHeight * zoomRef.current;

        // Excess in canvas coordinates
        const excessHeight = visualHeight - unscaledAvailHeight;

        // Divide by zoom to get scroll offset, add keyboard height in canvas coords
        const maxOffset = Math.max(0, excessHeight / zoomRef.current + keyboardHeightRef.current / ratioRef.current);

        //trace("maxYOffset", {
        //    scaledCanvasH: scaledCanvasHeight,
        //    unscaledCanvasH: unscaledCanvasHeight,
        //    addHeight: pageHeightAdditionRef.current,
        //    availH: availHeight,
        //    unscaledAvailH: unscaledAvailHeight,
        //    visualH: visualHeight,
        //    excessH: excessHeight,
        //    kbH: keyboardHeightRef.current,
        //    ratio: ratioRef.current,
        //    zoom: zoomRef.current,
        //    maxOffset
        //});

        return maxOffset;
    }

    function doZoom(newZoom: number) {
        if (zoomRef.current > 1 && newZoom <= 1) {
            setZoom(1);
            const y = modeRef.current == EditModes.Text ? moveCanvasRef.current.y : 0;
            setMoveCanvas({ x: 0, y })
        } else if (newZoom > 1) {
            setZoom(newZoom);

            analyticEvent(LocalAnalyticEvent.zoom_used, {
                zoom_level: newZoom
            });
        }
        setTimeout(() => verifyCurrentEditTextIsVisible(), 50);
    }

    function handleMoveCanvas(newOffset: Offset) {
        const pageHeightExceedsSpace = canvasSizeRef.current.height > availableheight();

        // Allow movement if zoomed, in text mode, or if page height exceeds space
        if (zoomRef.current == 1 && modeRef.current != EditModes.Text && !pageHeightExceedsSpace) return;

        let { x, y } = newOffset;
        // A NaN offset would stick (clamping preserves it) and reach native transforms
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        //trace("set move before", x, y)

        // When zoomed in, allow both horizontal and vertical movement
        // When not zoomed, only allow vertical in text mode or when page height exceeds space
        const verticalOnly = (zoomRef.current == 1 && (modeRef.current == EditModes.Text || pageHeightExceedsSpace));

        x = verticalOnly ? moveCanvasRef.current.x : Math.min(Math.max(x, -maxXOffset() / ratioRef.current), 0);

        y = Math.min(Math.max(y, -maxYOffset() / ratioRef.current), 0);
        // Eagerly update ref so rapid keyboardDidShow events see the latest value
        // (useEffect sync only runs after paint, which is too late)
        moveCanvasRef.current = { x, y };
        setMoveCanvas({ x, y });
    }

    //trace("windowSize", windowSize)
    return (
        <View
            style={styles.mainContainer}
        >
            {/* <View style={{ position: "absolute", left: sideMargin, top: 100, height: 5, width: canvasSize.width, backgroundColor: "green", zIndex: 10000 }} />

            
            <View style={{ position: "absolute", left: 0, top: 110, height: 5, width: windowSize.width, backgroundColor: "yellow", zIndex: 10000 }} />
            <View style={{ position: "absolute", left: 100, top: toolbarHeight + dimensions.toolbarMargin, height: canvasSize.height, width: 5, backgroundColor: "red", zIndex: 10000 }} /> */}
            {/* {[...Array(100).keys()].map((i: number) => (<View key={i}
                style={{ position: "absolute", left: 0, top: toolbarHeight + dimensions.toolbarMargin + i * 25, height: 2, width: windowSize.width, backgroundColor: "yellow", zIndex: 10000 }}
            >
                <Text style={{ position: "absolute", left: 100, top: -13 }}>{i * 25}</Text>
            </View>))}

            <View 
                style={{ position: "absolute", left: 0, top: toolbarHeight + dimensions.toolbarMargin + keyboardTop -2, height: 2, width: windowSize.width, backgroundColor: "red", zIndex: 10000 }}
            >
                <Text style={{ position: "absolute", left: 100, top: -13 }}>kb</Text>
            </View> */}

            {busy &&
                <View style={styles.busy}>
                    <ActivityIndicator size="large" /></View>
            }
            {rasterBusy && !busy &&
                <Animated.View style={styles.busy} entering={rasterBusyEntering} pointerEvents="none">
                    <ActivityIndicator size="large" /></Animated.View>
            }

            {__DEV__ &&
                // for e2e tests (dev builds only): what the page holds, read by the tests through its label
                <View testID="editor-state" pointerEvents="none" style={styles.e2eState}
                    accessible accessibilityLabel={editorStateLabel()} />}

            {toast && <View style={styles.toast} pointerEvents="none" testID="editor-toast">
                <AppText style={styles.toastText}>{toast}</AppText>
            </View>}

            {shareProgress >= 0 && <View style={globalStyles.progressBarHost}>
                <AppText style={{ fontSize: 28, marginBottom: 5 }}>{fTranslate("ExportProgress",
                    shareProgressPage.toString(),
                    (pageRef.current.count > 0 ? pageRef.current.count : 1).toString())
                }</AppText>
                <Progress.Bar width={windowSize.width * .6} progress={shareProgress} style={[isRTL() && { transform: [{ scaleX: -1 }] }]} />
            </View>}


            <FileContextMenu
                key={`${windowSize.width}-${windowSize.height}`}
                item={pageRef.current}
                folder={undefined}
                isLandscape={windowSize.height < windowSize.width}
                open={openContextMenu}
                height={windowSize.height * (windowSize.height < windowSize.width ? .70 : .80)}
                width={windowSize.width * .75}
                windowSize={windowSize}
                onClose={() => {
                    setOpenContextMenu(false);
                }}
                inFoldersMode={false}

                onRename={() => handleRename(true)}
                onDeletePage={pageRef.current && pageRef.current.count > 1 ? handleDeletePage : undefined}
                deletePageIndex={currPageIndex + 1}
                pagesCount={pageRef.current.count}
                onPageNavigator={pageRef.current && pageRef.current.count > 1 ? openPageNavigator : undefined}

                onDelete={undefined}
                onMove={undefined}
                onShareImgs={() => doShareAsImages(pageRef.current.name)}
                onSharePDF={() => doShareAsPDF(pageRef.current.name)}
                onShareIssieDocs={() => doShareAsWorksheet()}
                onShareFolder={undefined}
                shareCaption={undefined}
                onDuplicate={undefined}

                onUndoAll={handleUndoAll}
                onLockPage={handleLockPage}
                onUnlockPage={handleUnlockPage}
                hasLock={hasLock}

                onBlankPage={() => handleAddBlankPage(FileSystem.StaticPages.Blank)}
                onLinesPage={() => handleAddBlankPage(FileSystem.StaticPages.Lines)}
                onMathPage={() => handleAddBlankPage(FileSystem.StaticPages.Math)}
                onAddFromCamera={() => handleNewPage(SRC_CAMERA)}
                onAddFromMediaLib={() => handleNewPage(SRC_GALLERY)}
            />

            <EditorToolbar
                ref={toolbarRef}
                windowSize={windowSize}
                onGoBack={() => navigation.goBack()}
                onPrint={doPrint}
                onUndo={() => {
                    // undo drops a selection not acted on (it is not in the history)
                    if (pendingCutRef.current) {
                        discardPendingCut();
                        deselectPiece();
                        return;
                    }
                    if (queue.current.undo()) {
                        afterUndoRedo(true);
                    }
                }}
                canUndo={queue.current.canUndo()}
                canRedo={queue.current.canRedo()}
                onRedo={() => {
                    if (pendingCutRef.current) {
                        discardPendingCut();
                        deselectPiece();
                    }
                    if (queue.current.redo()) {
                        afterUndoRedo(false);
                    }
                }}
                Table={tables?.[0]} // example if you only use the first table
                fontSize4Toolbar={(size: number) => size}///ratioRef.current}
                onZoomOut={() => doZoom(zoomRef.current - 0.5)}
                onZoomIn={() => doZoom(zoomRef.current + 0.5)}
                eraseMode={eraseMode}
                onEraser={handleEraserPressed}
                onRulerMode={handleRulerMode}
                onTextMode={handleTextMode}
                onImageMode={handleImageMode}
                onAudioMode={handleAudioMode}
                onAddAudio={handleAddAudio}
                onBrushMode={onBrushMode}
                onMarkerMode={onMarkerMode}
                onVoiceMode={onVoiceMode}
                onTableMode={handleTableMode}
                onCutMode={handleCutMode}
                onFillMode={handleFillMode}
                onAddImageFromGallery={() => addImage(SRC_GALLERY)}
                onAddImageFromCamera={() => addImage(SRC_CAMERA)}
                TableActions={TableActions}
                isRulerMode={mode === EditModes.Ruler}
                isTableMode={mode === EditModes.Table}
                isMarkerMode={mode === EditModes.Marker}
                isTextMode={mode === EditModes.Text}
                isAudioMode={mode === EditModes.Audio}
                isImageMode={mode === EditModes.Image}
                isVoiceMode={false}
                isBrushMode={mode === EditModes.Brush}
                isCutMode={mode === EditModes.Cut}
                isFillMode={mode === EditModes.Fill}
                fillColor={fillColor}
                cutShape={cutShape}
                onSelectCutShape={setCutShape}
                fontSize={fontSize}
                textAlignment={textAlignment}
                showCenterTextAlignment={currentEdited.textId && texts.find(t => t.id == currentEdited.textId)?.tableId}
                strokeWidth={mode === EditModes.Ruler ? rulerStrokeWidth : strokeWidth}
                markerWidth={markerWidth}
                sideMargin={sideMargin}
                onSelectColor={handleSelectColor}
                brushColor={brushColor}
                textColor={textColor}
                markerColor={markerColor}
                rulerColor={rulerColor}
                tableColor={tableColor}
                onSelectTextSize={onTextSize}
                onSelectTextAlignment={onTextAlignment}
                onSelectFont={setTextFont}
                textFont={textFont}
                textBold={textBold}
                textItalic={textItalic}
                textUnderline={textUnderline}
                onSelectTextBold={setTextBold}
                onSelectTextItalic={setTextItalic}
                onSelectTextUnderline={setTextUnderline}
                onSelectBrushSize={onBrushSize}
                onSelectMarkerSize={onMarkerSize}
                onToolBarDimensionsChange={handleToolbarDimensionChange}
                maxFloatingHeight={windowSize.height - keyboardHeight}
                onMicPress={handleMicPress}
                onSpeakPress={handleSpeakPress}
                isRecording={isRecording}
                isSpeaking={isSpeaking}
            />
            <View style={styles.topMargin} />
            {/* <ViewShot ref={mainViewRef} options={{ format: "jpg", quality: 0.9, result: share ? "base64" : "tmpfile" }}> */}



            <CanvasScroll
                offset={moveCanvas}
                canvasHeight={canvasSize.height}
                kbHeight={keyboardHeight}
                originalBgImageHeight={originalBgImageHeight}
                top={toolbarHeight + dimensions.toolbarMargin}
                width={Math.min(sideMargin, 50)}
                ratio={ratio}
                zoom={zoom}
                onScroll={(amount) => {
                    canvasRef.current?.isMoving?.(true)
                    handleMoveCanvas({ x: moveCanvas.x, y: amount })
                }}
                onScrollEnd={() => canvasRef.current?.isMoving?.(false)}
            />


            <Canvas
                ref={canvasRef}
                testID="editor-canvas"
                style={{ overflow: 'hidden', backgroundColor: 'gray' }}
                offset={moveCanvas}
                canvasWidth={canvasSize.width}
                canvasHeight={canvasSize.height}// - toolbarHeight - dimensions.toolbarMargin}
                ratio={ratio}
                canvasTop={canvasTop}
                keyboardTop={keyboardTop}
                onFormatBarCovered={keepBottomAboveKeyboard}
                zoom={zoom}
                onZoom={(newZoom) => doZoom(newZoom)}
                onMoveCanvas={handleMoveCanvas}
                sideMargin={sideMargin}
                paths={paths}
                texts={texts}
                lines={lines}
                images={images}
                tables={tables}
                overlays={overlays}
                selectionRect={selectionRect}
                selectionLasso={selectionLasso}
                showCutWhiteouts={background === undefined}
                elements={audios}
                renderElements={handleRenderElements}
                elementsAttr={handleElementsAttr}
                currentEdited={currentEdited}
                onTextChanged={handleTextChanged}
                onTextCursorChange={() => {
                    verifyCurrentEditTextIsVisible();
                }}
                onSketchStart={handleSketchStart}
                onSketchStep={handleSketchStep}
                onSketchEnd={handleSketchEnd}

                sketchColor={eraseMode ? '#00000000' : (mode == EditModes.Marker ? markerColor + MARKER_TRANSPARENCY_CONSTANT : brushColor)}
                sketchStrokeWidth={eraseMode ? (mode == EditModes.Marker ? Math.max(15, markerWidth * 3) : Math.max(15, strokeWidth * 3)) :
                    (mode == EditModes.Marker ? markerWidth : strokeWidth)}

                onCanvasClick={handleCanvasClick}
                onMoveElement={handleMove}
                onMoveEnd={handleMoveEnd}
                onMoveTablePart={handleMoveTablePart}
                onMoveTablePartEnd={handleMoveTablePartEnd}
                onDeleteElement={handleDelete}
                onCopyElement={handleCopyPiece}
                onFormatText={handleFormatText}
                onTextClipboard={handleTextClipboard}
                textFormatEnabled={textStylingOn()}
                onTextAlignment={onTextAlignment}
                onTextYOverflow={handleTextYOverflow}
                imageSource={{ uri: currentFile }}
                background={background}
                originalBgImageHeight={originalBgImageHeight}
                currentElementType={mode2ElementType(mode)}
                language={kbLanguage}
            />
            {/* </ViewShot> */}

            <FloatingSpeechButtons
                visible={speakDictateEnabled && speakDictateFloating && !!currentEdited.textId && mode === EditModes.Text}
                isRecording={isRecording}
                isSpeaking={isSpeaking}
                onMicPress={handleMicPress}
                onSpeakPress={handleSpeakPress}
                keyboardHeight={keyboardHeight}
                windowSize={windowSize}
                sideMargin={sideMargin}
            />

            {/** page navigator button */}
            {pageRef.current && pageRef.current.count > 1 && !showPageNavigator &&
                <View style={{ position: 'absolute', bottom: 50, alignSelf: 'center', zIndex: 100 }}>
                    {getRoundedButton(openPageNavigator, 'view-agenda-outline', "", 30, 30, { width: 60, height: 40 }, 'row', true, undefined, undefined, undefined, "MDI", "nav-page-navigator")}
                </View>}

            {showPageNavigator && pageRef.current && pageRef.current.count > 1 &&
                <PageNavigator
                    sheet={pageRef.current}
                    currentIndex={currPageIndex}
                    top={toolbarHeight + dimensions.toolbarMargin}
                    bottom={0}
                    referenceWidth={canvasSize.width}
                    onSelectPage={goToPage}
                    onClose={() => setShowPageNavigator(false)}
                />}

            {/** previous page button */}
            {
                pageRef.current && pageRef.current.count > 0 && currentFile !== pageRef.current.getPage(0) ?
                    <View style={{ position: 'absolute', bottom: 50, left: 10, width: 155, height: 40, zIndex: 100 }}>
                        {getRoundedButton(() => movePage(-1), 'chevron-left', translate("BtnPreviousPage"), 30, 30, { width: 125, height: 40 }, 'row-reverse', true, undefined, undefined, undefined, "MI", "nav-prev-page")}
                    </View> :
                    null
            }
            {/** next page button */}
            {
                pageRef.current && pageRef.current.count > 1 &&
                    currentFile !== pageRef.current.getPage(pageRef.current.count - 1) ?
                    <View style={{ position: 'absolute', bottom: 50, right: 10, height: 40, zIndex: 100 }}>
                        {getRoundedButton(() => movePage(1), 'chevron-right', translate("BtnNextPage"), 30, 30, { width: 125, height: 40 }, 'row', true, undefined, undefined, undefined, "MI", "nav-next-page")}
                    </View> :
                    null
            }

            {moveArrows(windowSize, keyboardHeight, zoom, moveCanvas, toolbarHeight, floatingToolbarHeight, mode)}
        </View>
    );



}

// -------------------------------------------------------------------------
//                             STYLES
// -------------------------------------------------------------------------
const styles = StyleSheet.create({
    mainContainer: {
        zIndex: 10,
        backgroundColor: semanticColors.mainAreaBG,
        width: '100%',
        height: '100%',
        direction: "ltr"
    },
    topMargin: {
        height: dimensions.toolbarMargin,
        width: '100%',
        zIndex: 25,
        backgroundColor: semanticColors.mainAreaBG,
    },
    busy: {
        position: 'absolute',
        left: "48%",
        top: "40%",
        zIndex: 1000
    },
    e2eState: { position: "absolute", left: 0, top: 0, width: 1, height: 1, opacity: 0.01 },
    toast: {
        position: 'absolute',
        alignSelf: 'center',
        bottom: 80,
        zIndex: 100000,
        backgroundColor: 'rgba(40,40,40,0.85)',
        borderRadius: 20,
        paddingHorizontal: 20,
        paddingVertical: 10,
    },
    toastText: {
        color: 'white',
        fontSize: 20,
    },
    moveCanvasButton: {
        position: 'absolute',
        zIndex: 100000
    }
})
